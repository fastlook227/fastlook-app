-- FAST LOOK 3D · Fase B: mapa 3D, acomodo de mercancía y solicitudes de búsqueda. Ejecución manual, atómica y repetible.
-- Requiere fastlook_ubicaciones.sql ya instalado. ANTES: consultas/preflight_ubicaciones_fase_b.sql.
-- DESPUÉS: consultas/verificacion_ubicaciones_fase_b.sql. Reversión: fastlook_ubicaciones_fase_b_rollback.sql.
--   · NO modifica public.productos: ni stock, ni precio. Acomodar o encontrar mercancía jamás suma existencias.
--   · Vincular el mapa, crear solicitudes y finalizarlas: sólo KIKEADMIN. Aceptar y responder: trabajador activo destinatario.
--   · Una solicitud la toma un solo trabajador: el UPDATE condicionado a estado = 'ABIERTA' evita que dos la acepten.
begin;

do $$
begin
  if to_regprocedure('public._kikeadmin_ubicaciones()') is null or to_regclass('public.ubicaciones_reportes') is null then
    raise exception 'DEPENDENCIA: instala primero fastlook_ubicaciones.sql';
  end if;
end $$;

-- ---------- Mapa 3D: referencia del objeto del modelo (Sweet Home 3D) y punto del marcador ----------
create or replace function public._referencia_3d_valida(p jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select p is null or (
    jsonb_typeof(p) = 'object' and p ->> 'version' = '1'
    and (not p ? 'objeto_id' or (jsonb_typeof(p -> 'objeto_id') = 'string' and char_length(p ->> 'objeto_id') between 1 and 100))
    and (not p ? 'objeto_nombre' or (jsonb_typeof(p -> 'objeto_nombre') = 'string' and char_length(p ->> 'objeto_nombre') <= 120))
    and (not p ? 'punto' or (jsonb_typeof(p -> 'punto') = 'array' and jsonb_array_length(p -> 'punto') = 3
         and not exists (select 1 from jsonb_array_elements(p -> 'punto') e where jsonb_typeof(e) <> 'number' or abs((e #>> '{}')::numeric) > 100000)))
    and not exists (select 1 from jsonb_object_keys(p) k where k not in ('version', 'objeto_id', 'objeto_nombre', 'punto'))
    and pg_column_size(p) < 2000);
$$;

create or replace function public.vincular_ubicacion_3d(p_id uuid, p_referencia jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_anterior public.ubicaciones;
begin
  v_actor := public._kikeadmin_ubicaciones();
  if not public._referencia_3d_valida(p_referencia) then raise exception using errcode = '22023', message = 'REFERENCIA_INVALIDA: La referencia del mapa no es válida.'; end if;
  select * into v_anterior from public.ubicaciones where id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'NO_EXISTE: La ubicación no existe.'; end if;
  update public.ubicaciones set referencia_3d = p_referencia, version = version + 1, updated_at = clock_timestamp(), updated_by = v_actor where id = p_id;
  perform public._historial_ubicaciones('UBICACION', p_id, p_id, null, case when p_referencia is null then 'DESVINCULAR_MAPA' else 'VINCULAR_MAPA' end,
    jsonb_build_object('referencia_3d', v_anterior.referencia_3d), jsonb_build_object('referencia_3d', p_referencia), v_actor);
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Reportes: nuevos motivos de «Llegó mercancía» ----------
alter table public.ubicaciones_reportes drop constraint if exists ubicaciones_reportes_tipo_check;
alter table public.ubicaciones_reportes add constraint ubicaciones_reportes_tipo_check
  check (tipo in ('UBICACION_INCORRECTA', 'NO_LOCALIZADO', 'OTRO', 'ESPACIO_LLENO', 'PRODUCTO_NUEVO', 'NECESITO_AYUDA'));

create or replace function public.reportar_ubicacion(p_producto_id uuid, p_ubicacion_id uuid, p_tipo text, p_comentario text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_id uuid;
begin
  v_actor := public._usuario_ubicaciones();
  if p_tipo is null or p_tipo not in ('UBICACION_INCORRECTA', 'NO_LOCALIZADO', 'OTRO', 'ESPACIO_LLENO', 'PRODUCTO_NUEVO', 'NECESITO_AYUDA') then
    raise exception using errcode = '22023', message = 'TIPO_INVALIDO: Tipo de reporte no válido.'; end if;
  if char_length(p_comentario) > 1000 then raise exception using errcode = '22023', message = 'COMENTARIO_LARGO: Máximo 1000 caracteres.'; end if;
  if p_producto_id is null and p_ubicacion_id is null and nullif(btrim(p_comentario), '') is null then
    raise exception using errcode = '22023', message = 'SIN_REFERENCIA: Indica el producto, la ubicación o describe el problema.'; end if;
  if p_producto_id is not null and not exists (select 1 from public.productos where id = p_producto_id) then raise exception using errcode = 'P0002', message = 'PRODUCTO_INVALIDO: El producto no existe.'; end if;
  if p_ubicacion_id is not null and not exists (select 1 from public.ubicaciones where id = p_ubicacion_id and activa) then raise exception using errcode = 'P0002', message = 'UBICACION_INVALIDA: La ubicación no existe.'; end if;
  select id into v_id from public.ubicaciones_reportes where estado = 'ABIERTO' and creado_por = v_actor and tipo = p_tipo
    and producto_id is not distinct from p_producto_id and ubicacion_id is not distinct from p_ubicacion_id;
  if v_id is not null then return jsonb_build_object('ok', true, 'id', v_id, 'duplicado', true); end if;
  insert into public.ubicaciones_reportes (producto_id, ubicacion_id, tipo, comentario, creado_por)
  values (p_producto_id, p_ubicacion_id, p_tipo, nullif(btrim(p_comentario), ''), v_actor) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- ---------- Llegó mercancía: «terminé de acomodar» = confirmación física + historial. NUNCA toca el stock. ----------
create or replace function public.registrar_acomodo(p_producto_id uuid, p_ubicacion_id uuid, p_cantidad integer default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_fila public.ubicaciones_productos;
begin
  v_actor := public._usuario_ubicaciones();
  if p_cantidad is not null and p_cantidad not between 1 and 100000 then raise exception using errcode = '22023', message = 'CANTIDAD_INVALIDA: Cantidad entre 1 y 100000.'; end if;
  update public.ubicaciones_productos a set confirmado_at = clock_timestamp(), confirmado_por = v_actor
  from public.ubicaciones u where u.id = a.ubicacion_id and u.activa and a.producto_id = p_producto_id and a.ubicacion_id = p_ubicacion_id returning a.* into v_fila;
  if v_fila.id is null then raise exception using errcode = 'P0002', message = 'NO_ASIGNADO: Ese producto no tiene registrada esa ubicación; repórtalo para que KIKEADMIN la asigne.'; end if;
  perform public._historial_ubicaciones('ASIGNACION', v_fila.id, p_ubicacion_id, p_producto_id, 'ACOMODAR', null,
    jsonb_build_object('confirmado_at', v_fila.confirmado_at, 'cantidad_informada', p_cantidad), v_actor);
  return jsonb_build_object('ok', true, 'confirmado_at', v_fila.confirmado_at);
end $$;

-- ---------- Solicitudes de búsqueda ----------
alter table public.ubicaciones_historial drop constraint if exists ubicaciones_historial_entidad_check;
alter table public.ubicaciones_historial add constraint ubicaciones_historial_entidad_check check (entidad in ('UBICACION', 'ASIGNACION', 'ALIAS', 'REPORTE', 'SOLICITUD'));

create table if not exists public.ubicaciones_solicitudes (
  id uuid primary key default gen_random_uuid(),
  producto_id uuid references public.productos(id) on delete set null,
  descripcion text check (char_length(descripcion) <= 500),
  cantidad integer check (cantidad between 1 and 100000),
  variante text check (char_length(variante) <= 120),
  prioridad text not null default 'NORMAL' check (prioridad in ('NORMAL', 'ALTA', 'URGENTE')),
  observaciones text check (char_length(observaciones) <= 1000),
  requiere_evidencia boolean not null default false,
  para_todos boolean not null default false,
  estado text not null default 'ABIERTA' check (estado in ('ABIERTA', 'ACEPTADA', 'RESPONDIDA', 'FINALIZADA', 'CANCELADA')),
  aceptada_por uuid references public.usuarios(id), aceptada_at timestamptz,
  respuesta text check (respuesta in ('ENCONTRADO', 'PARCIAL', 'SIN_EXISTENCIA', 'NO_LOCALIZADO', 'UBICACION_INCORRECTA', 'NECESITO_AYUDA')),
  respuesta_comentario text check (char_length(respuesta_comentario) <= 1000),
  respuesta_cantidad integer check (respuesta_cantidad between 0 and 100000),
  respuesta_ubicacion_id uuid references public.ubicaciones(id) on delete set null,
  evidencia_ruta text check (char_length(evidencia_ruta) <= 300), evidencia_miniatura_ruta text check (char_length(evidencia_miniatura_ruta) <= 300),
  respondida_at timestamptz,
  finalizada_por uuid references public.usuarios(id), finalizada_at timestamptz, nota_final text check (char_length(nota_final) <= 1000),
  created_by uuid not null references public.usuarios(id), created_at timestamptz not null default now(),
  version integer not null default 1,
  constraint ubicaciones_solicitud_aceptada check ((estado = 'ABIERTA') = (aceptada_por is null) or estado in ('FINALIZADA', 'CANCELADA')),
  constraint ubicaciones_solicitud_respondida check ((estado in ('RESPONDIDA') ) <= (respuesta is not null and respondida_at is not null))
);
-- «Producto o descripción» lo exige crear_solicitud_busqueda, no la tabla: si se borra el producto (p. ej. «Eliminar definitivamente»
-- en Cascos) producto_id pasa a null y una restricción aquí impediría ese borrado.
alter table public.ubicaciones_solicitudes drop constraint if exists ubicaciones_solicitud_objeto;
create index if not exists ubicaciones_solicitudes_estado_idx on public.ubicaciones_solicitudes (estado, created_at desc);
create table if not exists public.ubicaciones_solicitudes_destinatarios (
  solicitud_id uuid not null references public.ubicaciones_solicitudes(id) on delete cascade,
  usuario_id uuid not null references public.usuarios(id),
  primary key (solicitud_id, usuario_id)
);
create index if not exists ubicaciones_solicitudes_dest_usuario_idx on public.ubicaciones_solicitudes_destinatarios (usuario_id);
alter table public.ubicaciones_solicitudes enable row level security;
alter table public.ubicaciones_solicitudes_destinatarios enable row level security;
revoke all on table public.ubicaciones_solicitudes, public.ubicaciones_solicitudes_destinatarios from public, anon, authenticated;

create or replace function public._solicitud_visible(p_solicitud public.ubicaciones_solicitudes, p_usuario uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_solicitud.para_todos or p_solicitud.aceptada_por = p_usuario
    or exists (select 1 from public.ubicaciones_solicitudes_destinatarios d where d.solicitud_id = p_solicitud.id and d.usuario_id = p_usuario);
$$;

create or replace function public._json_solicitud(s public.ubicaciones_solicitudes)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'producto_id', s.producto_id, 'descripcion', s.descripcion, 'cantidad', s.cantidad, 'variante', s.variante,
    'prioridad', s.prioridad, 'observaciones', s.observaciones, 'requiere_evidencia', s.requiere_evidencia, 'para_todos', s.para_todos, 'estado', s.estado,
    'aceptada_por', s.aceptada_por, 'aceptada_por_nombre', (select nombre from public.usuarios where id = s.aceptada_por), 'aceptada_at', s.aceptada_at,
    'respuesta', s.respuesta, 'respuesta_comentario', s.respuesta_comentario, 'respuesta_cantidad', s.respuesta_cantidad, 'respuesta_ubicacion_id', s.respuesta_ubicacion_id,
    'evidencia_ruta', s.evidencia_ruta, 'evidencia_miniatura_ruta', s.evidencia_miniatura_ruta, 'respondida_at', s.respondida_at,
    'finalizada_por_nombre', (select nombre from public.usuarios where id = s.finalizada_por), 'finalizada_at', s.finalizada_at, 'nota_final', s.nota_final,
    'creada_por_nombre', (select nombre from public.usuarios where id = s.created_by), 'created_at', s.created_at, 'version', s.version,
    'destinatarios', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'nombre', u.nombre) order by u.nombre)
      from public.ubicaciones_solicitudes_destinatarios d join public.usuarios u on u.id = d.usuario_id where d.solicitud_id = s.id), '[]'::jsonb));
$$;

create or replace function public.crear_solicitud_busqueda(p_datos jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_solicitud public.ubicaciones_solicitudes; v_destinos uuid[]; v_para_todos boolean := coalesce((p_datos ->> 'para_todos')::boolean, false);
begin
  v_actor := public._kikeadmin_ubicaciones();
  select coalesce(array_agg(distinct x::uuid), '{}') into v_destinos from jsonb_array_elements_text(coalesce(p_datos -> 'destinatarios', '[]'::jsonb)) x;
  if not v_para_todos and cardinality(v_destinos) = 0 then raise exception using errcode = '22023', message = 'SIN_DESTINATARIOS: Elige al menos un trabajador o «Todos».'; end if;
  if cardinality(v_destinos) > 0 and (select count(*) from public.usuarios where id = any(v_destinos) and activo and rol in ('Admin', 'Vendedor')) <> cardinality(v_destinos) then
    raise exception using errcode = '22023', message = 'DESTINATARIO_INVALIDO: Algún trabajador no existe o está inactivo.'; end if;
  if nullif(p_datos ->> 'producto_id', '') is not null and not exists (select 1 from public.productos where id = (p_datos ->> 'producto_id')::uuid) then
    raise exception using errcode = 'P0002', message = 'PRODUCTO_INVALIDO: El producto no existe.'; end if;
  if nullif(p_datos ->> 'producto_id', '') is null and nullif(btrim(p_datos ->> 'descripcion'), '') is null then
    raise exception using errcode = '22023', message = 'SIN_OBJETO: Elige un producto o describe lo que se debe buscar.'; end if;
  insert into public.ubicaciones_solicitudes (producto_id, descripcion, cantidad, variante, prioridad, observaciones, requiere_evidencia, para_todos, created_by)
  values (nullif(p_datos ->> 'producto_id', '')::uuid, nullif(btrim(p_datos ->> 'descripcion'), ''), nullif(p_datos ->> 'cantidad', '')::integer,
    nullif(btrim(p_datos ->> 'variante'), ''), coalesce(nullif(p_datos ->> 'prioridad', ''), 'NORMAL'), nullif(btrim(p_datos ->> 'observaciones'), ''),
    coalesce((p_datos ->> 'requiere_evidencia')::boolean, false), v_para_todos, v_actor)
  returning * into v_solicitud;
  insert into public.ubicaciones_solicitudes_destinatarios (solicitud_id, usuario_id) select v_solicitud.id, unnest(v_destinos);
  perform public._historial_ubicaciones('SOLICITUD', v_solicitud.id, null, v_solicitud.producto_id, 'CREAR_SOLICITUD', null, public._json_solicitud(v_solicitud), v_actor);
  return jsonb_build_object('ok', true, 'id', v_solicitud.id);
end $$;

-- Mis tareas: lo que puedo aceptar y lo que ya tomé (los últimos 30 días).
create or replace function public.obtener_tareas_ubicaciones()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid; v_admin boolean;
begin
  v_actor := public._usuario_ubicaciones(); v_admin := public._es_kikeadmin_ubicaciones();
  return jsonb_build_object(
    'mias', coalesce((select jsonb_agg(public._json_solicitud(s) order by (s.prioridad = 'URGENTE') desc, (s.prioridad = 'ALTA') desc, s.created_at desc)
      from public.ubicaciones_solicitudes s where s.created_at > now() - interval '30 days' and public._solicitud_visible(s, v_actor)
        and (s.estado = 'ABIERTA' or (s.aceptada_por = v_actor and s.estado in ('ACEPTADA', 'RESPONDIDA')))), '[]'::jsonb),
    -- KIKEADMIN revisa todas las de los últimos 30 días.
    'todas', case when v_admin then coalesce((select jsonb_agg(public._json_solicitud(s) order by s.created_at desc)
      from (select * from public.ubicaciones_solicitudes where created_at > now() - interval '30 days' order by created_at desc limit 300) s), '[]'::jsonb) else '[]'::jsonb end,
    'trabajadores', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'rol', rol) order by nombre)
      from public.usuarios where activo and rol in ('Admin', 'Vendedor')), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- Para la campana: pendientes de aceptar visibles para mí + las que tengo tomadas sin responder.
create or replace function public.contar_tareas_ubicaciones()
returns integer language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid;
begin
  v_actor := public._usuario_ubicaciones();
  return (select count(*) from public.ubicaciones_solicitudes s where s.created_at > now() - interval '30 days'
    and ((s.estado = 'ABIERTA' and public._solicitud_visible(s, v_actor)) or (s.estado = 'ACEPTADA' and s.aceptada_por = v_actor)))::integer;
end $$;

create or replace function public.aceptar_solicitud_busqueda(p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_solicitud public.ubicaciones_solicitudes;
begin
  v_actor := public._usuario_ubicaciones();
  -- Condicionado a ABIERTA: si dos aceptan a la vez, el segundo no encuentra la fila.
  update public.ubicaciones_solicitudes s set estado = 'ACEPTADA', aceptada_por = v_actor, aceptada_at = clock_timestamp(), version = version + 1
  where s.id = p_id and s.estado = 'ABIERTA' and public._solicitud_visible(s, v_actor) returning * into v_solicitud;
  if v_solicitud.id is null then
    if exists (select 1 from public.ubicaciones_solicitudes s where s.id = p_id and s.estado <> 'ABIERTA') then
      raise exception using errcode = '55000', message = 'YA_TOMADA: Otro trabajador ya la aceptó o la solicitud cerró.'; end if;
    raise exception using errcode = 'P0002', message = 'NO_EXISTE: La solicitud no existe o no es para ti.';
  end if;
  perform public._historial_ubicaciones('SOLICITUD', p_id, null, v_solicitud.producto_id, 'ACEPTAR_SOLICITUD', null, jsonb_build_object('aceptada_por', v_actor), v_actor);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.liberar_solicitud_busqueda(p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_solicitud public.ubicaciones_solicitudes;
begin
  v_actor := public._usuario_ubicaciones();
  update public.ubicaciones_solicitudes set estado = 'ABIERTA', aceptada_por = null, aceptada_at = null, version = version + 1
  where id = p_id and estado = 'ACEPTADA' and aceptada_por = v_actor returning * into v_solicitud;
  if v_solicitud.id is null then raise exception using errcode = 'P0002', message = 'NO_ES_TUYA: Sólo quien la aceptó puede soltarla mientras no responda.'; end if;
  perform public._historial_ubicaciones('SOLICITUD', p_id, null, v_solicitud.producto_id, 'LIBERAR_SOLICITUD', null, null, v_actor);
  return jsonb_build_object('ok', true);
end $$;

-- La evidencia se sube primero (ruta /api/ubicaciones/fotos) y aquí se registra; sólo quien aceptó y antes de responder.
create or replace function public.registrar_evidencia_solicitud(p_id uuid, p_ruta text, p_miniatura_ruta text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid;
begin
  v_actor := public._usuario_ubicaciones();
  if p_ruta !~ ('^solicitudes/' || p_id::text || '/[0-9a-f-]{36}/foto\.(webp|jpg)$') or p_miniatura_ruta !~ ('^solicitudes/' || p_id::text || '/[0-9a-f-]{36}/thumb\.(webp|jpg)$') then
    raise exception using errcode = '22023', message = 'RUTA_INVALIDA: La evidencia no pertenece a esta solicitud.'; end if;
  update public.ubicaciones_solicitudes set evidencia_ruta = p_ruta, evidencia_miniatura_ruta = p_miniatura_ruta, version = version + 1
  where id = p_id and estado = 'ACEPTADA' and aceptada_por = v_actor;
  if not found then raise exception using errcode = 'P0002', message = 'NO_ES_TUYA: Acepta la solicitud antes de subir evidencia.'; end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.responder_solicitud_busqueda(p_id uuid, p_respuesta text, p_comentario text default null, p_cantidad integer default null, p_ubicacion_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_solicitud public.ubicaciones_solicitudes;
begin
  v_actor := public._usuario_ubicaciones();
  if p_respuesta is null or p_respuesta not in ('ENCONTRADO', 'PARCIAL', 'SIN_EXISTENCIA', 'NO_LOCALIZADO', 'UBICACION_INCORRECTA', 'NECESITO_AYUDA') then
    raise exception using errcode = '22023', message = 'RESPUESTA_INVALIDA: Elige una respuesta.'; end if;
  if char_length(p_comentario) > 1000 then raise exception using errcode = '22023', message = 'COMENTARIO_LARGO: Máximo 1000 caracteres.'; end if;
  if p_cantidad is not null and p_cantidad not between 0 and 100000 then raise exception using errcode = '22023', message = 'CANTIDAD_INVALIDA: Cantidad no válida.'; end if;
  if p_ubicacion_id is not null and not exists (select 1 from public.ubicaciones where id = p_ubicacion_id and activa) then raise exception using errcode = 'P0002', message = 'UBICACION_INVALIDA: La ubicación no existe.'; end if;
  select * into v_solicitud from public.ubicaciones_solicitudes where id = p_id for update;
  if v_solicitud.id is null or v_solicitud.estado <> 'ACEPTADA' or v_solicitud.aceptada_por <> v_actor then
    raise exception using errcode = '55000', message = 'NO_ES_TUYA: Sólo quien aceptó la solicitud puede responderla.'; end if;
  if v_solicitud.requiere_evidencia and p_respuesta in ('ENCONTRADO', 'PARCIAL') and v_solicitud.evidencia_ruta is null then
    raise exception using errcode = '22023', message = 'FALTA_EVIDENCIA: KIKEADMIN pidió una fotografía como evidencia.'; end if;
  update public.ubicaciones_solicitudes set estado = 'RESPONDIDA', respuesta = p_respuesta, respuesta_comentario = nullif(btrim(p_comentario), ''),
    respuesta_cantidad = p_cantidad, respuesta_ubicacion_id = p_ubicacion_id, respondida_at = clock_timestamp(), version = version + 1
  where id = p_id returning * into v_solicitud;
  perform public._historial_ubicaciones('SOLICITUD', p_id, p_ubicacion_id, v_solicitud.producto_id, 'RESPONDER_SOLICITUD', null,
    jsonb_build_object('respuesta', p_respuesta, 'cantidad', p_cantidad, 'comentario', v_solicitud.respuesta_comentario), v_actor);
  return jsonb_build_object('ok', true);
end $$;

-- KIKEADMIN cierra: FINALIZADA (revisada) o CANCELADA (ya no hace falta). No se borra nada.
create or replace function public.finalizar_solicitud_busqueda(p_id uuid, p_cancelar boolean default false, p_nota text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_solicitud public.ubicaciones_solicitudes;
begin
  v_actor := public._kikeadmin_ubicaciones();
  update public.ubicaciones_solicitudes set estado = case when coalesce(p_cancelar, false) then 'CANCELADA' else 'FINALIZADA' end,
    finalizada_por = v_actor, finalizada_at = clock_timestamp(), nota_final = nullif(btrim(left(p_nota, 1000)), ''), version = version + 1
  where id = p_id and estado not in ('FINALIZADA', 'CANCELADA') and (coalesce(p_cancelar, false) or estado = 'RESPONDIDA') returning * into v_solicitud;
  if v_solicitud.id is null then raise exception using errcode = '55000', message = 'NO_SE_PUEDE_CERRAR: Sólo se finaliza una solicitud respondida; las demás se cancelan.'; end if;
  perform public._historial_ubicaciones('SOLICITUD', p_id, null, v_solicitud.producto_id, case when p_cancelar then 'CANCELAR_SOLICITUD' else 'FINALIZAR_SOLICITUD' end, null,
    jsonb_build_object('nota', v_solicitud.nota_final), v_actor);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public._referencia_3d_valida(jsonb), public.vincular_ubicacion_3d(uuid, jsonb), public.reportar_ubicacion(uuid, uuid, text, text),
  public.registrar_acomodo(uuid, uuid, integer), public._solicitud_visible(public.ubicaciones_solicitudes, uuid), public._json_solicitud(public.ubicaciones_solicitudes),
  public.crear_solicitud_busqueda(jsonb), public.obtener_tareas_ubicaciones(), public.contar_tareas_ubicaciones(), public.aceptar_solicitud_busqueda(uuid),
  public.liberar_solicitud_busqueda(uuid), public.registrar_evidencia_solicitud(uuid, text, text), public.responder_solicitud_busqueda(uuid, text, text, integer, uuid),
  public.finalizar_solicitud_busqueda(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.vincular_ubicacion_3d(uuid, jsonb), public.reportar_ubicacion(uuid, uuid, text, text), public.registrar_acomodo(uuid, uuid, integer),
  public.crear_solicitud_busqueda(jsonb), public.obtener_tareas_ubicaciones(), public.contar_tareas_ubicaciones(), public.aceptar_solicitud_busqueda(uuid),
  public.liberar_solicitud_busqueda(uuid), public.registrar_evidencia_solicitud(uuid, text, text), public.responder_solicitud_busqueda(uuid, text, text, integer, uuid),
  public.finalizar_solicitud_busqueda(uuid, boolean, text) to authenticated;
commit;
