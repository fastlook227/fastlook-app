-- FAST LOOK · costos de proveedor protegidos con contraseña (botón de ojo). Ejecución manual; atómica; repetible.
-- Requiere las Fases B, C, D y E instaladas (fastlook_catalogo_piloto_seguro.sql) y pgcrypto en el esquema extensions.
-- Preflight: consultas/preflight_costos_proveedor.sql · Verificación: consultas/verificacion_costos_proveedor.sql
-- Reversión: fastlook_costos_proveedor_protegidos_rollback.sql. No toca productos, precios, imágenes, existencias ni ventas.
--
-- Qué cambia:
--   1. La BASE DE DATOS decide si se ven costos: obtener_catalogo_proveedores y obtener_sugerencias_precio_admin sólo los
--      devuelven a un Admin activo con un permiso vigente (15 min) para SU usuario y SU sesión (claim session_id del JWT).
--      Ni la API ni una llamada directa a Supabase con la anon key los obtienen sin ese permiso.
--   2. desbloquear_costos_proveedor(contraseña): compara con un hash bcrypt (pgcrypto); 5 fallos = 15 min de bloqueo,
--      persistente y global (no depende del servidor web). Registra cada evento en costos_proveedor_eventos.
--   3. La contraseña nunca está en el código: un dueño con acceso al Dashboard autoriza por 10 minutos a un Admin
--      (autorizar_contrasena_costos_proveedor, sólo ejecutable desde el SQL Editor) y ese Admin la fija con
--      scripts/configurar-contrasena-costos.mjs. Sólo se guarda el hash.
--   4. authenticated deja de leer devoluciones.costo_revertido y utilidad_revertida (incluyen costo de proveedor).
--   5. Los precios de venta, el ×1.30, la oferta vigente, tickets, ventas externas, devoluciones y Corte no cambian.
begin;

do $$
begin
  if to_regprocedure('extensions.crypt(text,text)') is null or to_regprocedure('extensions.gen_salt(text,integer)') is null then
    raise exception 'DEPENDENCIA: falta pgcrypto en el esquema extensions';
  end if;
  if to_regprocedure('auth.jwt()') is null then raise exception 'DEPENDENCIA: falta auth.jwt()'; end if;
  if to_regprocedure('public._oferta_vigente_catalogo(uuid)') is null or to_regprocedure('public.obtener_revision_importacion_catalogo(uuid)') is null
     or to_regprocedure('public.obtener_sugerencias_precio_admin()') is null or to_regclass('public.fastlook_migracion_respaldos') is null then
    raise exception 'DEPENDENCIA: aplica antes las Fases C, D y E (fastlook_catalogo_piloto_seguro.sql)';
  end if;
end $$;

-- RESPALDO de los originales ("do nothing" conserva el primero si se reaplica).
insert into public.fastlook_migracion_respaldos (migracion, objeto, definicion)
select 'costos_proveedor_protegidos_v1', p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
where p.oid in ('public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure, 'public.obtener_sugerencias_precio_admin()'::regprocedure)
on conflict (migracion, objeto) do nothing;
do $$
begin
  if (select count(*) from public.fastlook_migracion_respaldos where migracion = 'costos_proveedor_protegidos_v1') <> 2 then
    raise exception 'RESPALDO_INCOMPLETO: faltan obtener_catalogo_proveedores u obtener_sugerencias_precio_admin';
  end if;
  if exists (select 1 from public.fastlook_migracion_respaldos where migracion = 'costos_proveedor_protegidos_v1' and definicion like '%_costos_proveedor_expira%') then
    raise exception 'RESPALDO_INVALIDO: el respaldo contiene una versión de esta migración, no el original';
  end if;
  if not exists (select 1 from public.fastlook_migracion_respaldos where migracion = 'costos_proveedor_protegidos_v1'
                 and objeto like 'obtener_catalogo_proveedores%' and definicion like '%precio_venta_override%') then
    raise exception 'VERSION_INESPERADA: obtener_catalogo_proveedores no es la versión de la Fase D';
  end if;
end $$;

-- 1. ESTADO DE SEGURIDAD: sin permisos para anon/authenticated; sólo lo leen las funciones de abajo.
create table if not exists public.costos_proveedor_config (
  id boolean primary key default true check (id),
  hash text check (hash is null or hash ~ '^\$2[abxy]\$1[0-4]\$[./A-Za-z0-9]{53}$'),
  autorizado_usuario uuid references public.usuarios(id), autorizado_hasta timestamptz,
  actualizado_at timestamptz not null default now());
insert into public.costos_proveedor_config (id) values (true) on conflict (id) do nothing;
create table if not exists public.costos_proveedor_permisos (
  usuario_id uuid not null references public.usuarios(id) on delete cascade, session_id text not null, expira timestamptz not null,
  created_at timestamptz not null default now(), primary key (usuario_id, session_id));
create table if not exists public.costos_proveedor_intentos (
  usuario_id uuid primary key references public.usuarios(id) on delete cascade, fallos integer not null default 0,
  bloqueado_hasta timestamptz, ultimo_intento timestamptz);
create table if not exists public.costos_proveedor_eventos (
  id bigint generated always as identity primary key, usuario_id uuid, evento text not null
    check (evento in ('DESBLOQUEO','FALLO','BLOQUEO','CIERRE','AUTORIZACION','CONTRASENA_CONFIGURADA')),
  created_at timestamptz not null default now());
alter table public.costos_proveedor_config enable row level security;
alter table public.costos_proveedor_permisos enable row level security;
alter table public.costos_proveedor_intentos enable row level security;
alter table public.costos_proveedor_eventos enable row level security;
revoke all on table public.costos_proveedor_config, public.costos_proveedor_permisos, public.costos_proveedor_intentos,
  public.costos_proveedor_eventos from public, anon, authenticated;

-- 2. PERMISO VIGENTE (interno): expiración si el usuario actual es Admin activo y tiene permiso para esta sesión.
create or replace function public._costos_proveedor_expira()
returns timestamptz language sql stable security definer set search_path = '' as $$
  select p.expira from public.costos_proveedor_permisos p
  join public.usuarios u on u.id = p.usuario_id and u.activo = true and u.rol = 'Admin'
  where p.usuario_id = auth.uid() and p.session_id = coalesce(auth.jwt()->>'session_id', '') and p.expira > now()
    and exists (select 1 from public.costos_proveedor_config c where c.hash is not null)
$$;

create or replace function public.estado_costos_proveedor()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_admin boolean; v_expira timestamptz := public._costos_proveedor_expira();
begin
  select exists (select 1 from public.usuarios u where u.id = auth.uid() and u.activo = true and u.rol = 'Admin') into v_admin;
  return jsonb_build_object('disponible', v_admin and exists (select 1 from public.costos_proveedor_config where hash is not null),
    'visibles', v_expira is not null, 'expira', v_expira,
    'bloqueado_hasta', case when v_admin then (select i.bloqueado_hasta from public.costos_proveedor_intentos i where i.usuario_id = auth.uid() and i.bloqueado_hasta > now()) end,
    'puede_configurar', v_admin and exists (select 1 from public.costos_proveedor_config c where c.autorizado_usuario = auth.uid() and c.autorizado_hasta > now()));
end $$;

-- Nunca lanza error tras contar un intento (un error desharía el contador): responde {ok:false, codigo}.
create or replace function public.desbloquear_costos_proveedor(p_contrasena text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_sesion text := coalesce(auth.jwt()->>'session_id', ''); v_hash text; v_i public.costos_proveedor_intentos%rowtype; v_expira timestamptz;
begin
  if not exists (select 1 from public.usuarios u where u.id = v_actor and u.activo = true and u.rol = 'Admin') then
    raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Sólo un Admin activo puede ver costos.';
  end if;
  if v_sesion = '' then return jsonb_build_object('ok', false, 'codigo', 'SIN_SESION'); end if;
  select hash into v_hash from public.costos_proveedor_config where id;
  if v_hash is null then return jsonb_build_object('ok', false, 'codigo', 'NO_CONFIGURADO'); end if;
  insert into public.costos_proveedor_intentos (usuario_id) values (v_actor) on conflict (usuario_id) do nothing;
  select * into v_i from public.costos_proveedor_intentos where usuario_id = v_actor for update;
  if v_i.bloqueado_hasta > now() then return jsonb_build_object('ok', false, 'codigo', 'BLOQUEADO', 'bloqueado_hasta', v_i.bloqueado_hasta); end if;
  if p_contrasena is not null and length(p_contrasena) between 1 and 200 and extensions.crypt(p_contrasena, v_hash) = v_hash then
    update public.costos_proveedor_intentos set fallos = 0, bloqueado_hasta = null, ultimo_intento = now() where usuario_id = v_actor;
    delete from public.costos_proveedor_permisos where usuario_id = v_actor and expira <= now();
    v_expira := now() + interval '15 minutes';
    insert into public.costos_proveedor_permisos (usuario_id, session_id, expira) values (v_actor, v_sesion, v_expira)
    on conflict (usuario_id, session_id) do update set expira = excluded.expira, created_at = now();
    insert into public.costos_proveedor_eventos (usuario_id, evento) values (v_actor, 'DESBLOQUEO');
    return jsonb_build_object('ok', true, 'expira', v_expira);
  end if;
  -- Tras vencer un bloqueo, el conteo empieza de nuevo.
  v_i.fallos := case when v_i.bloqueado_hasta is not null then 1 else v_i.fallos + 1 end;
  update public.costos_proveedor_intentos set fallos = case when v_i.fallos >= 5 then 0 else v_i.fallos end,
    bloqueado_hasta = case when v_i.fallos >= 5 then now() + interval '15 minutes' end, ultimo_intento = now() where usuario_id = v_actor;
  insert into public.costos_proveedor_eventos (usuario_id, evento) values (v_actor, case when v_i.fallos >= 5 then 'BLOQUEO' else 'FALLO' end);
  if v_i.fallos >= 5 then return jsonb_build_object('ok', false, 'codigo', 'BLOQUEADO', 'bloqueado_hasta', now() + interval '15 minutes'); end if;
  return jsonb_build_object('ok', false, 'codigo', 'INCORRECTA', 'restantes', 5 - v_i.fallos);
end $$;

create or replace function public.bloquear_costos_proveedor()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  delete from public.costos_proveedor_permisos where usuario_id = auth.uid() and session_id = coalesce(auth.jwt()->>'session_id', '');
  if found then insert into public.costos_proveedor_eventos (usuario_id, evento) values (auth.uid(), 'CIERRE'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Sólo SQL Editor (postgres): habilita a ese Admin a fijar o cambiar la contraseña durante 10 minutos.
create or replace function public.autorizar_contrasena_costos_proveedor(p_correo text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_usuario uuid;
begin
  select u.id into v_usuario from public.usuarios u where lower(btrim(u.correo)) = lower(btrim(p_correo)) and u.activo = true and u.rol = 'Admin';
  if v_usuario is null then raise exception using errcode = 'P0002', message = 'ADMIN_INEXISTENTE: No hay un Admin activo con ese correo.'; end if;
  update public.costos_proveedor_config set autorizado_usuario = v_usuario, autorizado_hasta = now() + interval '10 minutes', actualizado_at = now() where id;
  insert into public.costos_proveedor_eventos (usuario_id, evento) values (v_usuario, 'AUTORIZACION');
  return jsonb_build_object('ok', true, 'autorizado_hasta', now() + interval '10 minutes');
end $$;

-- La autorización se consume al usarla. Cambiar la contraseña cierra todos los permisos abiertos.
create or replace function public.configurar_contrasena_costos_proveedor(p_nueva text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if not exists (select 1 from public.usuarios u where u.id = v_actor and u.activo = true and u.rol = 'Admin')
     or not exists (select 1 from public.costos_proveedor_config c where c.autorizado_usuario = v_actor and c.autorizado_hasta > now()) then
    raise exception using errcode = '42501', message = 'SIN_AUTORIZACION: Pide al dueño que autorice el cambio desde Supabase.';
  end if;
  if p_nueva is null or length(p_nueva) < 12 or length(p_nueva) > 200 then
    raise exception using errcode = '22023', message = 'CONTRASENA_INVALIDA: Usa entre 12 y 200 caracteres.';
  end if;
  update public.costos_proveedor_config set hash = extensions.crypt(p_nueva, extensions.gen_salt('bf', 12)),
    autorizado_usuario = null, autorizado_hasta = null, actualizado_at = now() where id;
  delete from public.costos_proveedor_permisos where true;  -- "where" explícito: compatible con pg_safeupdate
  insert into public.costos_proveedor_eventos (usuario_id, evento) values (v_actor, 'CONTRASENA_CONFIGURADA');
  return jsonb_build_object('ok', true);
end $$;

-- 3. CATÁLOGO: idéntico a la Fase D salvo que ofertas, nivel de compra y precio sugerido (costo × 1.30) sólo viajan con
--    permiso. precio_venta (lo que se cobra) no cambia.
create or replace function public.obtener_catalogo_proveedores(p_busqueda text default '',p_proveedor text default null,p_limite integer default 60,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_admin boolean; v_productos jsonb; v_proveedores jsonb; v_expira timestamptz:=public._costos_proveedor_expira(); v_costos boolean:=v_expira is not null;
begin
  select u.rol='Admin' into v_admin from public.usuarios u where u.id=v_actor and u.activo=true and u.rol in('Admin','Vendedor');
  if not found then raise exception using errcode='42501',message='ROL_NO_PERMITIDO: Perfil no autorizado.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'proveedor_id',pr.id,'proveedor_clave',pr.clave,'proveedor_nombre',pr.nombre,
    'codigo_original',p.codigo_original,'codigo_barras',p.codigo_barras,'nombre',p.nombre,'descripcion',p.descripcion,'categoria',p.categoria,
    'marca',p.marca,'compatibilidades',p.compatibilidades,'variantes',p.variantes,'imagen_url',p.imagen_url,'imagen_thumbnail_url',p.imagen_thumbnail_url,
    'ambiguo',p.ambiguo,'inventario_producto_id',v.producto_id,'inventario_precio',i.precio,'precio_venta_sugerido',case when v_costos then o.precio_sugerido end,
    'precio_venta',coalesce(p.precio_venta_override,o.precio_sugerido),
    'precio_actualizado_at',p.precio_actualizado_at,'ofertas',case when v_costos then coalesce(ofs.ofertas,'[]'::jsonb) else '[]'::jsonb end)),'[]'::jsonb)
  into v_productos from (select cp.* from public.catalogo_productos cp join public.catalogo_proveedores x on x.id=cp.proveedor_id
    where cp.activo=true and (p_proveedor is null or x.clave=upper(p_proveedor)) and (coalesce(p_busqueda,'')='' or
      cp.codigo_original ilike '%'||p_busqueda||'%' or cp.nombre ilike '%'||p_busqueda||'%' or cp.descripcion ilike '%'||p_busqueda||'%' or cp.categoria ilike '%'||p_busqueda||'%' or cp.marca ilike '%'||p_busqueda||'%')
    order by cp.nombre limit greatest(1,least(p_limite,100)) offset greatest(p_offset,0)) p
  join public.catalogo_proveedores pr on pr.id=p.proveedor_id
  left join public.catalogo_vinculos_inventario v on v.catalogo_producto_id=p.id left join public.productos i on i.id=v.producto_id
  left join lateral(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'nivel',x.nivel,'descuento_porcentaje',x.descuento_porcentaje,'costo_efectivo',x.costo_efectivo,'precio_sugerido',x.precio_sugerido,'vigente_desde',x.vigente_desde) order by x.costo_efectivo),'[]'::jsonb) ofertas from public.catalogo_ofertas x where x.catalogo_producto_id=p.id and x.activo=true) ofs on true
  left join lateral public._oferta_vigente_catalogo(p.id) o on true;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'clave',clave,'nombre',nombre,'nivel_compra',case when v_costos then nivel_compra else null end) order by nombre),'[]'::jsonb) into v_proveedores from public.catalogo_proveedores where activo=true;
  return jsonb_build_object('productos',v_productos,'proveedores',v_proveedores,'es_admin',v_admin,'costos_visibles',v_costos,'costos_expiran',v_expira,
    'desbloqueo_disponible',v_admin and exists(select 1 from public.costos_proveedor_config where hash is not null));
end; $$;

-- 4. SUGERENCIAS: idéntico a la Fase D salvo que el costo y el margen de artículos EXTERNOS sólo viajan con permiso.
--    (El costo de inventario propio sigue como estaba: ya es visible para Admin en Inventario.)
create or replace function public.obtener_sugerencias_precio_admin()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_resultado jsonb; v_costos boolean := public._costos_proveedor_expira() is not null;
begin
  if not exists (select 1 from public.usuarios where id = auth.uid() and activo = true and rol = 'Admin') then
    raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Sólo Admin consulta sugerencias.';
  end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.ultima_venta desc), '[]'::jsonb) into v_resultado
  from (
    select e.tipo, e.articulo_id, case when e.tipo = 'inventario' then e.articulo_id end as producto_id, n.codigo, n.nombre, n.proveedor,
           e.lista as precio_anterior, e.precio as precio_candidato, case when e.tipo = 'inventario' or v_costos then n.costo end as costo,
           case when (e.tipo = 'inventario' or v_costos) and n.costo is not null and e.precio > 0 then round((e.precio - n.costo) / e.precio * 100, 1) end as margen_estimado_pct,
           count(distinct e.ticket_id) as tickets, min(e.fecha) as primera_venta, max(e.fecha) as ultima_venta,
           jsonb_agg(jsonb_build_object('ticket_id', e.ticket_id, 'folio', e.folio, 'fecha', e.fecha, 'cantidad', e.cantidad, 'vendedor', e.vendedor) order by e.fecha) as evidencia
    from public._evidencia_precio_candidato() e
    cross join lateral (
      select p.codigo::text as codigo, p.nombre::text as nombre, null::text as proveedor, p.costo::numeric as costo
      from public.productos p where e.tipo = 'inventario' and p.id = e.articulo_id
      union all
      select cp.codigo_original, cp.nombre, pr.nombre, (select o.costo_efectivo from public._oferta_vigente_catalogo(cp.id) o)
      from public.catalogo_productos cp join public.catalogo_proveedores pr on pr.id = cp.proveedor_id
      where e.tipo = 'externo' and cp.id = e.articulo_id
    ) n
    group by e.tipo, e.articulo_id, n.codigo, n.nombre, n.proveedor, e.lista, e.precio, n.costo
    having count(distinct e.ticket_id) >= 4
  ) s;
  return v_resultado;
end $$;

-- 5. DEVOLUCIONES: costo_revertido y utilidad_revertida incluyen el costo de proveedor de las líneas externas (una
--    devolución de un solo artículo externo revela su costo exacto). authenticated deja de leerlas; el Corte las lee en el
--    servidor y los RPC de devolución (SECURITY DEFINER) las siguen escribiendo. Publicar ANTES el frontend que ya no usa
--    select('*') en devoluciones. Repetible: si ya es por columnas, sólo vuelve a fijar la misma lista.
do $$
declare v_columnas text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_columnas
  from information_schema.columns where table_schema = 'public' and table_name = 'devoluciones' and column_name not in ('costo_revertido', 'utilidad_revertida');
  revoke select on table public.devoluciones from authenticated;
  execute format('grant select (%s) on table public.devoluciones to authenticated', v_columnas);
end $$;

-- 6. PERMISOS
revoke all on function public._costos_proveedor_expira() from public, anon, authenticated;
revoke all on function public.autorizar_contrasena_costos_proveedor(text) from public, anon, authenticated;
revoke all on function public.estado_costos_proveedor() from public, anon;
revoke all on function public.desbloquear_costos_proveedor(text) from public, anon;
revoke all on function public.bloquear_costos_proveedor() from public, anon;
revoke all on function public.configurar_contrasena_costos_proveedor(text) from public, anon;
revoke all on function public.obtener_catalogo_proveedores(text,text,integer,integer) from public, anon;
revoke all on function public.obtener_sugerencias_precio_admin() from public, anon;
grant execute on function public.estado_costos_proveedor() to authenticated;
grant execute on function public.desbloquear_costos_proveedor(text) to authenticated;
grant execute on function public.bloquear_costos_proveedor() to authenticated;
grant execute on function public.configurar_contrasena_costos_proveedor(text) to authenticated;
grant execute on function public.obtener_catalogo_proveedores(text,text,integer,integer) to authenticated;
grant execute on function public.obtener_sugerencias_precio_admin() to authenticated;

commit;
