-- FAST LOOK 3D · Fase A: base de ubicaciones físicas (sin modelo 3D). Ejecución manual, atómica y repetible.
-- Requiere configuracion_kikeadmin (fastlook_reorganizacion_checkin_nomina.sql) y public.productos.
-- ANTES: consultas/preflight_ubicaciones.sql. DESPUÉS: consultas/verificacion_ubicaciones.sql. Reversión: fastlook_ubicaciones_rollback.sql.
--   · Sólo crea objetos nuevos. NO modifica public.productos (ni stock, ni precio, ni la columna de texto «ubicacion»).
--   · Tablas sin permisos directos: todo pasa por RPC. Consultar, confirmar y reportar: usuario activo (Admin/Vendedor).
--     Organizar (ubicaciones, asignaciones, alias, fotos, reportes): sólo KIKEADMIN activo.
--   · Cada cambio de organización queda en ubicaciones_historial dentro de la misma transacción.
--   · Borrar un producto (p. ej. «Eliminar definitivamente» en Cascos) sigue funcionando: sus asignaciones se borran
--     en cascada y el historial conserva la copia.
begin;

do $$
begin
  if to_regclass('public.configuracion_kikeadmin') is null or to_regclass('public.productos') is null or to_regclass('public.usuarios') is null then
    raise exception 'DEPENDENCIA: faltan productos, usuarios o configuracion_kikeadmin';
  end if;
  if (to_regclass('public.ubicaciones') is not null and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ubicaciones' and column_name = 'referencia_3d'))
     or (to_regclass('public.ubicaciones_productos') is not null and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ubicaciones_productos' and column_name = 'confirmado_at')) then
    raise exception 'OBJETO_PREVIO: ya existe una tabla ubicaciones* con otra estructura; revisa el preflight';
  end if;
end $$;

create table if not exists public.ubicaciones (
  id uuid primary key default gen_random_uuid(),   -- identificador interno estable (el código visible puede cambiar)
  codigo text not null check (codigo ~ '^[A-Z0-9][A-Z0-9./_-]{0,29}$'),
  nombre text not null check (char_length(btrim(nombre)) between 1 and 120),
  tipo text not null check (tipo in ('ESTABLECIMIENTO', 'ZONA', 'MUEBLE', 'NIVEL', 'COMPARTIMENTO')),
  padre_id uuid references public.ubicaciones(id) on delete restrict check (padre_id <> id),
  instrucciones text check (char_length(instrucciones) <= 2000),
  observaciones text check (char_length(observaciones) <= 2000),
  foto_ruta text check (char_length(foto_ruta) <= 300),
  miniatura_ruta text check (char_length(miniatura_ruta) <= 300),
  orden integer not null default 0 check (orden between 0 and 100000),
  referencia_3d jsonb check (referencia_3d is null or jsonb_typeof(referencia_3d) = 'object'),  -- Fase C: objeto del modelo, cámara, resaltado
  activa boolean not null default true,
  version integer not null default 1,
  created_at timestamptz not null default now(), created_by uuid not null references public.usuarios(id),
  updated_at timestamptz not null default now(), updated_by uuid not null references public.usuarios(id)
);
create unique index if not exists ubicaciones_codigo_uidx on public.ubicaciones (codigo);
create index if not exists ubicaciones_padre_idx on public.ubicaciones (padre_id, orden);

create table if not exists public.ubicaciones_productos (
  id uuid primary key default gen_random_uuid(),
  ubicacion_id uuid not null references public.ubicaciones(id) on delete restrict,
  producto_id uuid not null references public.productos(id) on delete cascade,
  rol text not null check (rol in ('PRINCIPAL', 'SECUNDARIA', 'ALMACEN')),
  notas text check (char_length(notas) <= 500),
  confirmado_at timestamptz, confirmado_por uuid references public.usuarios(id),
  created_at timestamptz not null default now(), created_by uuid not null references public.usuarios(id),
  updated_at timestamptz not null default now(), updated_by uuid not null references public.usuarios(id),
  unique (ubicacion_id, producto_id),
  constraint ubicaciones_confirmacion_consistente check ((confirmado_at is null) = (confirmado_por is null))
);
create unique index if not exists ubicaciones_productos_principal_uidx on public.ubicaciones_productos (producto_id) where rol = 'PRINCIPAL';
create index if not exists ubicaciones_productos_producto_idx on public.ubicaciones_productos (producto_id);

-- Nombres comunes / palabras alternativas para encontrar un producto («marranitas»). No duplica el producto.
create table if not exists public.productos_alias (
  producto_id uuid primary key references public.productos(id) on delete cascade,
  palabras text not null check (char_length(btrim(palabras)) between 1 and 500),
  updated_at timestamptz not null default now(), updated_by uuid not null references public.usuarios(id)
);

create table if not exists public.ubicaciones_reportes (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid references public.productos(id) on delete set null,
  ubicacion_id uuid references public.ubicaciones(id) on delete set null,
  tipo text not null check (tipo in ('UBICACION_INCORRECTA', 'NO_LOCALIZADO', 'OTRO')),
  comentario text check (char_length(comentario) <= 1000),
  estado text not null default 'ABIERTO' check (estado in ('ABIERTO', 'RESUELTO')),
  creado_por uuid not null references public.usuarios(id), created_at timestamptz not null default now(),
  resuelto_por uuid references public.usuarios(id), resuelto_at timestamptz, nota_resolucion text check (char_length(nota_resolucion) <= 1000),
  constraint ubicaciones_reporte_resuelto check ((estado = 'RESUELTO') = (resuelto_at is not null and resuelto_por is not null))
);
create index if not exists ubicaciones_reportes_estado_idx on public.ubicaciones_reportes (estado, created_at desc);

create table if not exists public.ubicaciones_historial (
  id uuid primary key default gen_random_uuid(),
  entidad text not null check (entidad in ('UBICACION', 'ASIGNACION', 'ALIAS', 'REPORTE')),
  entidad_id uuid not null,
  ubicacion_id uuid, producto_id uuid,   -- sin FK: el historial sobrevive aunque se borre el producto
  operacion text not null check (char_length(operacion) <= 40),
  antes jsonb, despues jsonb,
  actor_id uuid not null references public.usuarios(id),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists ubicaciones_historial_idx on public.ubicaciones_historial (created_at desc);

alter table public.ubicaciones enable row level security;
alter table public.ubicaciones_productos enable row level security;
alter table public.productos_alias enable row level security;
alter table public.ubicaciones_reportes enable row level security;
alter table public.ubicaciones_historial enable row level security;
revoke all on table public.ubicaciones, public.ubicaciones_productos, public.productos_alias, public.ubicaciones_reportes, public.ubicaciones_historial
  from public, anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ubicaciones', 'ubicaciones', false, 1500000, array['image/webp', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public._usuario_ubicaciones()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null or not exists (select 1 from public.usuarios where id = v_actor and activo = true and rol in ('Admin', 'Vendedor')) then
    raise exception using errcode = '42501', message = 'USUARIO_NO_AUTORIZADO: Inicia sesión con un usuario activo.';
  end if;
  return v_actor;
end $$;

create or replace function public._es_kikeadmin_ubicaciones()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.configuracion_kikeadmin c join public.usuarios u on u.id = c.usuario_id
                 where c.id = true and c.usuario_id = auth.uid() and u.activo = true and u.rol = 'Admin');
$$;

create or replace function public._kikeadmin_ubicaciones()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid;
begin
  v_actor := public._usuario_ubicaciones();
  if not public._es_kikeadmin_ubicaciones() then raise exception using errcode = '42501', message = 'SOLO_KIKEADMIN: Sólo KIKEADMIN organiza las ubicaciones.'; end if;
  return v_actor;
end $$;

create or replace function public._historial_ubicaciones(p_entidad text, p_entidad_id uuid, p_ubicacion uuid, p_producto uuid, p_operacion text, p_antes jsonb, p_despues jsonb, p_actor uuid)
returns void language sql volatile security definer set search_path = '' as $$
  insert into public.ubicaciones_historial (entidad, entidad_id, ubicacion_id, producto_id, operacion, antes, despues, actor_id)
  values (p_entidad, p_entidad_id, p_ubicacion, p_producto, p_operacion, p_antes, p_despues, p_actor);
$$;

-- Lectura completa para la pantalla. Quien no es KIKEADMIN no ve ubicaciones inactivas ni reportes ajenos.
create or replace function public.obtener_panel_ubicaciones()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid; v_admin boolean;
begin
  v_actor := public._usuario_ubicaciones(); v_admin := public._es_kikeadmin_ubicaciones();
  return jsonb_build_object(
    'es_kikeadmin', v_admin,
    'ubicaciones', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'codigo', u.codigo, 'nombre', u.nombre, 'tipo', u.tipo, 'padre_id', u.padre_id,
        'instrucciones', u.instrucciones, 'observaciones', u.observaciones, 'foto_ruta', u.foto_ruta, 'miniatura_ruta', u.miniatura_ruta, 'orden', u.orden,
        'referencia_3d', u.referencia_3d, 'activa', u.activa, 'version', u.version, 'updated_at', u.updated_at) order by u.orden, u.codigo)
      from public.ubicaciones u where u.activa or v_admin), '[]'::jsonb),
    'asignaciones', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'ubicacion_id', a.ubicacion_id, 'producto_id', a.producto_id, 'rol', a.rol,
        'notas', a.notas, 'confirmado_at', a.confirmado_at, 'confirmado_por_nombre', c.nombre))
      from public.ubicaciones_productos a join public.ubicaciones u on u.id = a.ubicacion_id left join public.usuarios c on c.id = a.confirmado_por
      where u.activa or v_admin), '[]'::jsonb),
    'alias', coalesce((select jsonb_agg(jsonb_build_object('producto_id', producto_id, 'palabras', palabras)) from public.productos_alias), '[]'::jsonb),
    'reportes', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'producto_id', r.producto_id, 'ubicacion_id', r.ubicacion_id, 'tipo', r.tipo,
        'comentario', r.comentario, 'estado', r.estado, 'creado_por_nombre', cu.nombre, 'created_at', r.created_at, 'resuelto_por_nombre', ru.nombre,
        'resuelto_at', r.resuelto_at, 'nota_resolucion', r.nota_resolucion) order by r.created_at desc)
      from (select * from public.ubicaciones_reportes r where (v_admin and (r.estado = 'ABIERTO' or r.resuelto_at > now() - interval '30 days'))
              or (not v_admin and r.creado_por = v_actor and r.estado = 'ABIERTO') order by r.created_at desc limit 300) r
      left join public.usuarios cu on cu.id = r.creado_por left join public.usuarios ru on ru.id = r.resuelto_por), '[]'::jsonb));
end $$;

create or replace function public.obtener_historial_ubicaciones()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid;
begin
  v_actor := public._kikeadmin_ubicaciones();
  return coalesce((select jsonb_agg(jsonb_build_object('entidad', h.entidad, 'operacion', h.operacion, 'ubicacion_id', h.ubicacion_id, 'producto_id', h.producto_id,
      'antes', h.antes, 'despues', h.despues, 'actor_nombre', u.nombre, 'created_at', h.created_at) order by h.created_at desc)
    from (select * from public.ubicaciones_historial order by created_at desc limit 300) h left join public.usuarios u on u.id = h.actor_id), '[]'::jsonb);
end $$;

-- Crear (p_id null) o editar. El código visible se normaliza a mayúsculas; el id interno nunca cambia.
create or replace function public.guardar_ubicacion(p_id uuid, p_version integer, p_datos jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid; v_anterior public.ubicaciones; v_nueva public.ubicaciones; v_padre uuid; v_cursor uuid; v_pasos integer := 0;
  v_codigo text := upper(regexp_replace(btrim(coalesce(p_datos ->> 'codigo', '')), '\s+', '', 'g'));
  v_nombre text := btrim(coalesce(p_datos ->> 'nombre', ''));
  v_tipo text := p_datos ->> 'tipo';
begin
  v_actor := public._kikeadmin_ubicaciones();
  if v_codigo !~ '^[A-Z0-9][A-Z0-9./_-]{0,29}$' then raise exception using errcode = '22023', message = 'CODIGO_INVALIDO: Usa letras, números, punto, guion o diagonal (máx. 30), p. ej. V1-A2.'; end if;
  if char_length(v_nombre) not between 1 and 120 then raise exception using errcode = '22023', message = 'NOMBRE_INVALIDO: El nombre es obligatorio (máx. 120).'; end if;
  if v_tipo is null or v_tipo not in ('ESTABLECIMIENTO', 'ZONA', 'MUEBLE', 'NIVEL', 'COMPARTIMENTO') then raise exception using errcode = '22023', message = 'TIPO_INVALIDO: Elige el tipo de ubicación.'; end if;
  if char_length(p_datos ->> 'instrucciones') > 2000 or char_length(p_datos ->> 'observaciones') > 2000 then raise exception using errcode = '22023', message = 'TEXTO_LARGO: Instrucciones y observaciones admiten 2000 caracteres.'; end if;
  v_padre := nullif(p_datos ->> 'padre_id', '')::uuid;
  if v_padre is not null and not exists (select 1 from public.ubicaciones where id = v_padre and activa) then raise exception using errcode = '22023', message = 'PADRE_INVALIDO: La ubicación superior no existe o está inactiva.'; end if;
  if exists (select 1 from public.ubicaciones where codigo = v_codigo and id is distinct from p_id) then raise exception using errcode = '23505', message = format('CODIGO_REPETIDO: El código %s ya existe.', v_codigo); end if;

  if p_id is null then
    insert into public.ubicaciones (codigo, nombre, tipo, padre_id, instrucciones, observaciones, orden, created_by, updated_by)
    values (v_codigo, v_nombre, v_tipo, v_padre, nullif(btrim(p_datos ->> 'instrucciones'), ''), nullif(btrim(p_datos ->> 'observaciones'), ''),
      coalesce((p_datos ->> 'orden')::integer, 0), v_actor, v_actor) returning * into v_nueva;
    perform public._historial_ubicaciones('UBICACION', v_nueva.id, v_nueva.id, null, 'CREAR', null, to_jsonb(v_nueva), v_actor);
    return jsonb_build_object('ok', true, 'id', v_nueva.id);
  end if;

  select * into v_anterior from public.ubicaciones where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'NO_EXISTE: La ubicación no existe.'; end if;
  if p_version is distinct from v_anterior.version then raise exception using errcode = '40001', message = 'VERSION_DESACTUALIZADA: Alguien más la modificó. Recarga e intenta de nuevo.'; end if;
  -- La ubicación superior no puede ser ella misma ni una de sus descendientes.
  v_cursor := v_padre;
  while v_cursor is not null loop
    if v_cursor = p_id then raise exception using errcode = '22023', message = 'CICLO: Una ubicación no puede quedar dentro de sí misma.'; end if;
    v_pasos := v_pasos + 1; if v_pasos > 20 then raise exception using errcode = '22023', message = 'PROFUNDIDAD: Demasiados niveles.'; end if;
    select padre_id into v_cursor from public.ubicaciones where id = v_cursor;
  end loop;
  update public.ubicaciones set codigo = v_codigo, nombre = v_nombre, tipo = v_tipo, padre_id = v_padre,
    instrucciones = nullif(btrim(p_datos ->> 'instrucciones'), ''), observaciones = nullif(btrim(p_datos ->> 'observaciones'), ''),
    orden = coalesce((p_datos ->> 'orden')::integer, 0), version = version + 1, updated_at = clock_timestamp(), updated_by = v_actor
  where id = p_id returning * into v_nueva;
  perform public._historial_ubicaciones('UBICACION', p_id, p_id, null, 'EDITAR', to_jsonb(v_anterior), to_jsonb(v_nueva), v_actor);
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

-- Desactivar sólo una ubicación vacía (sin productos ni ubicaciones activas dentro). Nada se borra.
create or replace function public.cambiar_estado_ubicacion(p_id uuid, p_activa boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_anterior public.ubicaciones;
begin
  v_actor := public._kikeadmin_ubicaciones();
  select * into v_anterior from public.ubicaciones where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'NO_EXISTE: La ubicación no existe.'; end if;
  if p_activa is null or p_activa = v_anterior.activa then return jsonb_build_object('ok', true, 'sin_cambios', true); end if;
  if not p_activa and exists (select 1 from public.ubicaciones_productos where ubicacion_id = p_id) then
    raise exception using errcode = '55000', message = 'TIENE_PRODUCTOS: Mueve o quita primero los productos de esta ubicación.'; end if;
  if not p_activa and exists (select 1 from public.ubicaciones where padre_id = p_id and activa) then
    raise exception using errcode = '55000', message = 'TIENE_SUBUBICACIONES: Desactiva primero las ubicaciones que contiene.'; end if;
  if p_activa and v_anterior.padre_id is not null and not exists (select 1 from public.ubicaciones where id = v_anterior.padre_id and activa) then
    raise exception using errcode = '55000', message = 'PADRE_INACTIVO: Reactiva primero la ubicación superior.'; end if;
  update public.ubicaciones set activa = p_activa, version = version + 1, updated_at = clock_timestamp(), updated_by = v_actor where id = p_id;
  perform public._historial_ubicaciones('UBICACION', p_id, p_id, null, case when p_activa then 'REACTIVAR' else 'DESACTIVAR' end, to_jsonb(v_anterior), null, v_actor);
  return jsonb_build_object('ok', true);
end $$;

-- Asignar o cambiar el papel de un producto en una ubicación. Sólo una PRINCIPAL por producto: la anterior pasa a SECUNDARIA.
create or replace function public.asignar_producto_ubicacion(p_producto_id uuid, p_ubicacion_id uuid, p_rol text, p_notas text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_anterior public.ubicaciones_productos; v_nueva public.ubicaciones_productos; v_degradada public.ubicaciones_productos;
begin
  v_actor := public._kikeadmin_ubicaciones();
  if p_rol is null or p_rol not in ('PRINCIPAL', 'SECUNDARIA', 'ALMACEN') then raise exception using errcode = '22023', message = 'ROL_INVALIDO: Elige principal, secundaria o almacén.'; end if;
  if char_length(p_notas) > 500 then raise exception using errcode = '22023', message = 'NOTAS_LARGAS: Las notas admiten 500 caracteres.'; end if;
  if not exists (select 1 from public.productos where id = p_producto_id and archivado is not true) then raise exception using errcode = 'P0002', message = 'PRODUCTO_INVALIDO: El producto no existe o está archivado.'; end if;
  if not exists (select 1 from public.ubicaciones where id = p_ubicacion_id and activa) then raise exception using errcode = 'P0002', message = 'UBICACION_INVALIDA: La ubicación no existe o está inactiva.'; end if;
  -- Serializa los cambios de un mismo producto (dos «principal» simultáneos).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ubicacion-producto:' || p_producto_id::text, 0));
  if p_rol = 'PRINCIPAL' then
    update public.ubicaciones_productos set rol = 'SECUNDARIA', updated_at = clock_timestamp(), updated_by = v_actor
    where producto_id = p_producto_id and rol = 'PRINCIPAL' and ubicacion_id <> p_ubicacion_id returning * into v_degradada;
    if v_degradada.id is not null then
      perform public._historial_ubicaciones('ASIGNACION', v_degradada.id, v_degradada.ubicacion_id, p_producto_id, 'PRINCIPAL_A_SECUNDARIA', null, to_jsonb(v_degradada), v_actor);
    end if;
  end if;
  select * into v_anterior from public.ubicaciones_productos where producto_id = p_producto_id and ubicacion_id = p_ubicacion_id for update;
  insert into public.ubicaciones_productos (ubicacion_id, producto_id, rol, notas, created_by, updated_by)
  values (p_ubicacion_id, p_producto_id, p_rol, nullif(btrim(p_notas), ''), v_actor, v_actor)
  on conflict (ubicacion_id, producto_id) do update set rol = excluded.rol, notas = excluded.notas, updated_at = clock_timestamp(), updated_by = v_actor
  returning * into v_nueva;
  perform public._historial_ubicaciones('ASIGNACION', v_nueva.id, p_ubicacion_id, p_producto_id, case when v_anterior.id is null then 'ASIGNAR' else 'CAMBIAR_ROL' end,
    case when v_anterior.id is null then null else to_jsonb(v_anterior) end, to_jsonb(v_nueva), v_actor);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.quitar_producto_ubicacion(p_producto_id uuid, p_ubicacion_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_anterior public.ubicaciones_productos;
begin
  v_actor := public._kikeadmin_ubicaciones();
  delete from public.ubicaciones_productos where producto_id = p_producto_id and ubicacion_id = p_ubicacion_id returning * into v_anterior;
  if v_anterior.id is null then raise exception using errcode = 'P0002', message = 'NO_ASIGNADO: El producto no está en esa ubicación.'; end if;
  perform public._historial_ubicaciones('ASIGNACION', v_anterior.id, p_ubicacion_id, p_producto_id, 'QUITAR', to_jsonb(v_anterior), null, v_actor);
  return jsonb_build_object('ok', true);
end $$;

-- Mover = conservar papel y notas en el destino y quitar del origen, en una sola transacción. La confirmación física se reinicia.
create or replace function public.mover_producto_ubicacion(p_producto_id uuid, p_desde uuid, p_hacia uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_origen public.ubicaciones_productos; v_destino public.ubicaciones_productos;
begin
  v_actor := public._kikeadmin_ubicaciones();
  if p_desde = p_hacia then raise exception using errcode = '22023', message = 'MISMA_UBICACION: Elige otra ubicación de destino.'; end if;
  if not exists (select 1 from public.ubicaciones where id = p_hacia and activa) then raise exception using errcode = 'P0002', message = 'UBICACION_INVALIDA: La ubicación de destino no existe o está inactiva.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ubicacion-producto:' || p_producto_id::text, 0));
  delete from public.ubicaciones_productos where producto_id = p_producto_id and ubicacion_id = p_desde returning * into v_origen;
  if v_origen.id is null then raise exception using errcode = 'P0002', message = 'NO_ASIGNADO: El producto no está en la ubicación de origen.'; end if;
  insert into public.ubicaciones_productos (ubicacion_id, producto_id, rol, notas, created_by, updated_by)
  values (p_hacia, p_producto_id, v_origen.rol, v_origen.notas, v_actor, v_actor)
  on conflict (ubicacion_id, producto_id) do update
    set rol = case when excluded.rol = 'PRINCIPAL' or public.ubicaciones_productos.rol = 'PRINCIPAL' then 'PRINCIPAL'
                   when excluded.rol = 'SECUNDARIA' or public.ubicaciones_productos.rol = 'SECUNDARIA' then 'SECUNDARIA' else 'ALMACEN' end,
        confirmado_at = null, confirmado_por = null, updated_at = clock_timestamp(), updated_by = v_actor
  returning * into v_destino;
  perform public._historial_ubicaciones('ASIGNACION', v_destino.id, p_hacia, p_producto_id, 'MOVER', to_jsonb(v_origen), to_jsonb(v_destino), v_actor);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.guardar_alias_producto(p_producto_id uuid, p_palabras text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_anterior public.productos_alias; v_texto text := nullif(btrim(p_palabras), '');
begin
  v_actor := public._kikeadmin_ubicaciones();
  if char_length(v_texto) > 500 then raise exception using errcode = '22023', message = 'ALIAS_LARGO: Máximo 500 caracteres.'; end if;
  if not exists (select 1 from public.productos where id = p_producto_id) then raise exception using errcode = 'P0002', message = 'PRODUCTO_INVALIDO: El producto no existe.'; end if;
  select * into v_anterior from public.productos_alias where producto_id = p_producto_id for update;
  if v_texto is null then delete from public.productos_alias where producto_id = p_producto_id;
  else insert into public.productos_alias (producto_id, palabras, updated_by) values (p_producto_id, v_texto, v_actor)
       on conflict (producto_id) do update set palabras = excluded.palabras, updated_at = clock_timestamp(), updated_by = v_actor;
  end if;
  perform public._historial_ubicaciones('ALIAS', p_producto_id, null, p_producto_id, 'GUARDAR', to_jsonb(v_anterior), jsonb_build_object('palabras', v_texto), v_actor);
  return jsonb_build_object('ok', true);
end $$;

-- Lo llama /api/ubicaciones/fotos después de subir los archivos. Las fotos anteriores se conservan en Storage.
create or replace function public.registrar_foto_ubicacion(p_id uuid, p_ruta text, p_miniatura_ruta text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_anterior public.ubicaciones;
begin
  v_actor := public._kikeadmin_ubicaciones();
  if p_ruta !~ ('^' || p_id::text || '/[0-9a-f-]{36}/foto\.(webp|jpg)$') or p_miniatura_ruta !~ ('^' || p_id::text || '/[0-9a-f-]{36}/thumb\.(webp|jpg)$') then
    raise exception using errcode = '22023', message = 'RUTA_INVALIDA: La fotografía no pertenece a esta ubicación.'; end if;
  select * into v_anterior from public.ubicaciones where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'NO_EXISTE: La ubicación no existe.'; end if;
  update public.ubicaciones set foto_ruta = p_ruta, miniatura_ruta = p_miniatura_ruta, version = version + 1, updated_at = clock_timestamp(), updated_by = v_actor where id = p_id;
  perform public._historial_ubicaciones('UBICACION', p_id, p_id, null, 'FOTO', jsonb_build_object('foto_ruta', v_anterior.foto_ruta), jsonb_build_object('foto_ruta', p_ruta), v_actor);
  return jsonb_build_object('ok', true);
end $$;

-- Cualquier trabajador activo: confirmar que vio el producto en esa ubicación (no cambia la organización ni el stock).
create or replace function public.confirmar_producto_ubicacion(p_producto_id uuid, p_ubicacion_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_fila public.ubicaciones_productos;
begin
  v_actor := public._usuario_ubicaciones();
  update public.ubicaciones_productos a set confirmado_at = clock_timestamp(), confirmado_por = v_actor
  from public.ubicaciones u where u.id = a.ubicacion_id and u.activa and a.producto_id = p_producto_id and a.ubicacion_id = p_ubicacion_id returning a.* into v_fila;
  if v_fila.id is null then raise exception using errcode = 'P0002', message = 'NO_ASIGNADO: El producto no está registrado en esa ubicación.'; end if;
  perform public._historial_ubicaciones('ASIGNACION', v_fila.id, p_ubicacion_id, p_producto_id, 'CONFIRMAR_FISICO', null, jsonb_build_object('confirmado_at', v_fila.confirmado_at), v_actor);
  return jsonb_build_object('ok', true, 'confirmado_at', v_fila.confirmado_at);
end $$;

create or replace function public.reportar_ubicacion(p_producto_id uuid, p_ubicacion_id uuid, p_tipo text, p_comentario text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_id uuid;
begin
  v_actor := public._usuario_ubicaciones();
  if p_tipo is null or p_tipo not in ('UBICACION_INCORRECTA', 'NO_LOCALIZADO', 'OTRO') then raise exception using errcode = '22023', message = 'TIPO_INVALIDO: Tipo de reporte no válido.'; end if;
  if char_length(p_comentario) > 1000 then raise exception using errcode = '22023', message = 'COMENTARIO_LARGO: Máximo 1000 caracteres.'; end if;
  if p_producto_id is null and p_ubicacion_id is null then raise exception using errcode = '22023', message = 'SIN_REFERENCIA: Indica el producto o la ubicación.'; end if;
  if p_producto_id is not null and not exists (select 1 from public.productos where id = p_producto_id) then raise exception using errcode = 'P0002', message = 'PRODUCTO_INVALIDO: El producto no existe.'; end if;
  if p_ubicacion_id is not null and not exists (select 1 from public.ubicaciones where id = p_ubicacion_id and activa) then raise exception using errcode = 'P0002', message = 'UBICACION_INVALIDA: La ubicación no existe.'; end if;
  -- El mismo reporte abierto del mismo trabajador no se duplica (doble toque, reintento).
  select id into v_id from public.ubicaciones_reportes where estado = 'ABIERTO' and creado_por = v_actor and tipo = p_tipo
    and producto_id is not distinct from p_producto_id and ubicacion_id is not distinct from p_ubicacion_id;
  if v_id is not null then return jsonb_build_object('ok', true, 'id', v_id, 'duplicado', true); end if;
  insert into public.ubicaciones_reportes (producto_id, ubicacion_id, tipo, comentario, creado_por)
  values (p_producto_id, p_ubicacion_id, p_tipo, nullif(btrim(p_comentario), ''), v_actor) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.resolver_reporte_ubicacion(p_id uuid, p_nota text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_reporte public.ubicaciones_reportes;
begin
  v_actor := public._kikeadmin_ubicaciones();
  update public.ubicaciones_reportes set estado = 'RESUELTO', resuelto_at = clock_timestamp(), resuelto_por = v_actor, nota_resolucion = nullif(btrim(left(p_nota, 1000)), '')
  where id = p_id and estado = 'ABIERTO' returning * into v_reporte;
  if v_reporte.id is null then raise exception using errcode = 'P0002', message = 'NO_EXISTE: El reporte no existe o ya se resolvió.'; end if;
  perform public._historial_ubicaciones('REPORTE', p_id, v_reporte.ubicacion_id, v_reporte.producto_id, 'RESOLVER', null, to_jsonb(v_reporte), v_actor);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public._usuario_ubicaciones(), public._es_kikeadmin_ubicaciones(), public._kikeadmin_ubicaciones(),
  public._historial_ubicaciones(text, uuid, uuid, uuid, text, jsonb, jsonb, uuid), public.obtener_panel_ubicaciones(), public.obtener_historial_ubicaciones(),
  public.guardar_ubicacion(uuid, integer, jsonb), public.cambiar_estado_ubicacion(uuid, boolean), public.asignar_producto_ubicacion(uuid, uuid, text, text),
  public.quitar_producto_ubicacion(uuid, uuid), public.mover_producto_ubicacion(uuid, uuid, uuid), public.guardar_alias_producto(uuid, text),
  public.registrar_foto_ubicacion(uuid, text, text), public.confirmar_producto_ubicacion(uuid, uuid), public.reportar_ubicacion(uuid, uuid, text, text),
  public.resolver_reporte_ubicacion(uuid, text) from public, anon, authenticated;
grant execute on function public.obtener_panel_ubicaciones(), public.obtener_historial_ubicaciones(), public.guardar_ubicacion(uuid, integer, jsonb),
  public.cambiar_estado_ubicacion(uuid, boolean), public.asignar_producto_ubicacion(uuid, uuid, text, text), public.quitar_producto_ubicacion(uuid, uuid),
  public.mover_producto_ubicacion(uuid, uuid, uuid), public.guardar_alias_producto(uuid, text), public.registrar_foto_ubicacion(uuid, text, text),
  public.confirmar_producto_ubicacion(uuid, uuid), public.reportar_ubicacion(uuid, uuid, text, text), public.resolver_reporte_ubicacion(uuid, text) to authenticated;
commit;
