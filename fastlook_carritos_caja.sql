-- FAST LOOK · «Enviar a caja principal»: un carrito preparado en un teléfono queda pendiente en Supabase hasta que la
-- computadora principal lo acepta (y lo cobra con el flujo normal: venta flexible, idempotencia y POS Bridge), lo rechaza
-- o el remitente lo cancela. Transferir NO registra venta, NO toca inventario, precios ni costos.
-- Ejecución manual; atómica; repetible. Requiere la tabla public.usuarios (roles Admin/Vendedor).
-- Verificación: consultas/verificacion_carritos_caja.sql · Reversión: fastlook_carritos_caja_rollback.sql
begin;

create table if not exists public.carritos_caja (
  id uuid primary key default gen_random_uuid(),
  clave_envio uuid not null unique,                         -- la genera el teléfono: un reintento o doble clic no duplica
  enviado_por uuid not null references public.usuarios(id),
  nombre text not null check (length(nombre) between 1 and 80),
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array' and jsonb_array_length(lineas) between 1 and 100),
  total_propuesto numeric(12,2) not null check (total_propuesto >= 0),
  estado text not null default 'PENDIENTE' check (estado in ('PENDIENTE', 'ACEPTADO', 'RECHAZADO', 'CANCELADO')),
  created_at timestamptz not null default now(),
  expira_at timestamptz not null default now() + interval '8 hours',  -- pasado este momento se muestra CADUCADO y no se acepta
  atendido_por uuid references public.usuarios(id),
  atendido_at timestamptz,
  motivo text check (motivo is null or length(motivo) <= 250)
);
create index if not exists carritos_caja_pendientes_idx on public.carritos_caja (created_at) where estado = 'PENDIENTE';
create index if not exists carritos_caja_remitente_idx on public.carritos_caja (enviado_por, created_at desc);
-- Sólo se usa por RPC: ninguna lectura ni escritura directa desde el navegador.
alter table public.carritos_caja enable row level security;
revoke all on table public.carritos_caja from public, anon, authenticated;

create or replace function public._usuario_caja_activo()
returns uuid language sql stable security definer set search_path = '' as $$
  select u.id from public.usuarios u where u.id = auth.uid() and u.activo = true and u.rol in ('Admin', 'Vendedor')
$$;

-- Valida la forma de cada línea (lo que el carrito necesita para reconstruirse) y devuelve el total propuesto.
create or replace function public._validar_lineas_carrito_caja(p_lineas jsonb)
returns numeric language plpgsql immutable set search_path = '' as $$
declare l jsonb; v_total numeric := 0; v_cantidad numeric; v_precio numeric; v_uuid text := '^[0-9a-fA-F-]{36}$';
begin
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) not between 1 and 100 or octet_length(p_lineas::text) > 65536 then
    raise exception using errcode = '22023', message = 'CARRITO_INVALIDO: Envía entre 1 y 100 líneas.';
  end if;
  for l in select value from jsonb_array_elements(p_lineas) loop
    if jsonb_typeof(l) <> 'object' or jsonb_typeof(l->'cantidad') <> 'number' or jsonb_typeof(l->'precio_unitario') <> 'number'
       or coalesce(length(l->>'nombre'), 0) not between 1 and 300 then
      raise exception using errcode = '22023', message = 'CARRITO_INVALIDO: Línea sin nombre, cantidad o precio.';
    end if;
    v_cantidad := (l->>'cantidad')::numeric; v_precio := (l->>'precio_unitario')::numeric;
    if v_cantidad <> trunc(v_cantidad) or v_cantidad not between 1 and 9999 or v_precio < 0 or v_precio > 9999999 or v_precio <> round(v_precio, 2) then
      raise exception using errcode = '22023', message = 'CARRITO_INVALIDO: Cantidad o precio fuera de rango.';
    end if;
    if not ((l->>'tipo' = 'inventario' and coalesce(l->>'producto_id', '') ~ v_uuid)
         or (l->>'tipo' = 'catalogo' and coalesce(l->>'catalogo_producto_id', '') ~ v_uuid)
         or (l->>'tipo' = 'personalizado' and coalesce(l->>'tipo_personalizado', '') <> '' and jsonb_typeof(l->'configuracion') = 'object')) then
      raise exception using errcode = '22023', message = 'CARRITO_INVALIDO: Tipo de línea desconocido o sin identificador.';
    end if;
    v_total := v_total + v_cantidad * v_precio;
  end loop;
  return round(v_total, 2);
end $$;

create or replace function public.enviar_carrito_caja(p_clave_envio uuid, p_nombre text, p_lineas jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := public._usuario_caja_activo(); v_total numeric; v_fila public.carritos_caja%rowtype;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Perfil no autorizado.'; end if;
  if p_clave_envio is null then raise exception using errcode = '22023', message = 'CARRITO_INVALIDO: Falta la clave de envío.'; end if;
  v_total := public._validar_lineas_carrito_caja(p_lineas);
  insert into public.carritos_caja (clave_envio, enviado_por, nombre, lineas, total_propuesto)
  values (p_clave_envio, v_actor, left(coalesce(nullif(btrim(p_nombre), ''), 'Carrito'), 80), p_lineas, v_total)
  on conflict (clave_envio) do nothing;
  select * into v_fila from public.carritos_caja where clave_envio = p_clave_envio;
  if v_fila.enviado_por <> v_actor then raise exception using errcode = '42501', message = 'CARRITO_AJENO: Esa clave de envío pertenece a otro usuario.'; end if;
  return jsonb_build_object('id', v_fila.id, 'estado', v_fila.estado, 'total_propuesto', v_fila.total_propuesto, 'creado', v_fila.created_at);
end $$;

-- Bandeja: pendientes vigentes de todos (para la caja) y los envíos propios de las últimas 24 h (para el teléfono).
create or replace function public.carritos_caja_bandeja()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := public._usuario_caja_activo();
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Perfil no autorizado.'; end if;
  return jsonb_build_object(
    'pendientes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'lineas', c.lineas, 'total_propuesto', c.total_propuesto,
        'enviado_por', c.enviado_por, 'enviado_por_nombre', u.nombre, 'created_at', c.created_at, 'expira_at', c.expira_at) order by c.created_at)
      from public.carritos_caja c join public.usuarios u on u.id = c.enviado_por
      where c.estado = 'PENDIENTE' and c.expira_at > now()), '[]'::jsonb),
    'mis_envios', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'total_propuesto', c.total_propuesto, 'articulos', jsonb_array_length(c.lineas),
        'estado', case when c.estado = 'PENDIENTE' and c.expira_at <= now() then 'CADUCADO' else c.estado end,
        'atendido_por_nombre', a.nombre, 'atendido_at', c.atendido_at, 'motivo', c.motivo, 'created_at', c.created_at) order by c.created_at desc)
      from public.carritos_caja c left join public.usuarios a on a.id = c.atendido_por
      where c.enviado_por = v_actor and c.created_at > now() - interval '24 hours'), '[]'::jsonb));
end $$;

-- Aceptar es atómico: sólo una caja gana. Repetir desde la misma sesión que ya lo aceptó (respuesta perdida) devuelve lo mismo.
create or replace function public.tomar_carrito_caja(p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := public._usuario_caja_activo(); v_fila public.carritos_caja%rowtype; v_quien text;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Perfil no autorizado.'; end if;
  update public.carritos_caja set estado = 'ACEPTADO', atendido_por = v_actor, atendido_at = now()
  where id = p_id and estado = 'PENDIENTE' and expira_at > now() returning * into v_fila;
  if not found then
    select * into v_fila from public.carritos_caja where id = p_id;
    if not found then raise exception using errcode = 'P0002', message = 'CARRITO_INEXISTENTE: El carrito no existe.'; end if;
    if v_fila.estado = 'ACEPTADO' and v_fila.atendido_por = v_actor then null;  -- reintento idempotente
    else
      select nombre into v_quien from public.usuarios where id = v_fila.atendido_por;
      raise exception using errcode = '55000', message = case
        when v_fila.estado = 'ACEPTADO' then 'CARRITO_YA_ACEPTADO: Lo aceptó ' || coalesce(v_quien, 'otro usuario') || '.'
        when v_fila.estado = 'PENDIENTE' then 'CARRITO_CADUCADO: El carrito caducó; pide que lo envíen de nuevo.'
        else 'CARRITO_NO_DISPONIBLE: El carrito fue ' || lower(v_fila.estado) || '.' end;
    end if;
  end if;
  return jsonb_build_object('id', v_fila.id, 'nombre', v_fila.nombre, 'lineas', v_fila.lineas, 'total_propuesto', v_fila.total_propuesto,
    'enviado_por_nombre', (select nombre from public.usuarios where id = v_fila.enviado_por), 'created_at', v_fila.created_at);
end $$;

-- Rechazar (caja) o cancelar (remitente): sólo mientras está pendiente. Ninguno toca ventas ni inventario.
create or replace function public.cerrar_carrito_caja(p_id uuid, p_accion text, p_motivo text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := public._usuario_caja_activo(); v_fila public.carritos_caja%rowtype;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Perfil no autorizado.'; end if;
  if p_accion not in ('RECHAZAR', 'CANCELAR') or length(coalesce(p_motivo, '')) > 250 then
    raise exception using errcode = '22023', message = 'DATOS_INVALIDOS: Acción RECHAZAR o CANCELAR y motivo de hasta 250 caracteres.';
  end if;
  update public.carritos_caja set estado = case when p_accion = 'RECHAZAR' then 'RECHAZADO' else 'CANCELADO' end,
    atendido_por = v_actor, atendido_at = now(), motivo = nullif(btrim(p_motivo), '')
  where id = p_id and estado = 'PENDIENTE' and (p_accion = 'RECHAZAR' or enviado_por = v_actor) returning * into v_fila;
  if not found then raise exception using errcode = '55000', message = 'CARRITO_NO_DISPONIBLE: Ya fue atendido o no te corresponde cancelarlo.'; end if;
  return jsonb_build_object('id', v_fila.id, 'estado', v_fila.estado);
end $$;

revoke all on function public._usuario_caja_activo() from public, anon, authenticated;
revoke all on function public._validar_lineas_carrito_caja(jsonb) from public, anon, authenticated;
revoke all on function public.enviar_carrito_caja(uuid, text, jsonb) from public, anon;
revoke all on function public.carritos_caja_bandeja() from public, anon;
revoke all on function public.tomar_carrito_caja(uuid) from public, anon;
revoke all on function public.cerrar_carrito_caja(uuid, text, text) from public, anon;
grant execute on function public.enviar_carrito_caja(uuid, text, jsonb) to authenticated;
grant execute on function public.carritos_caja_bandeja() to authenticated;
grant execute on function public.tomar_carrito_caja(uuid) to authenticated;
grant execute on function public.cerrar_carrito_caja(uuid, text, text) to authenticated;

commit;
