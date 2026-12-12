-- FAST LOOK 3D · Reversión de fastlook_ubicaciones_fase_b.sql. Ejecución manual; atómica; repetible. No toca productos ni la Fase A
-- (salvo devolver reportar_ubicacion y las restricciones a su versión original).
-- PROTECCIÓN: se niega si hay solicitudes, reportes con los motivos nuevos o ubicaciones vinculadas al mapa, salvo que en la MISMA sesión:
--   set fastlook.confirmar_borrado_fase_b = 'BORRAR_FASE_B';
-- (las referencias 3D se vacían y los reportes con motivos nuevos pasan a «OTRO» conservando su comentario).
begin;
do $$
begin
  if to_regclass('public.ubicaciones_solicitudes') is null and to_regprocedure('public.registrar_acomodo(uuid,uuid,integer)') is null then
    raise notice 'YA_REVERTIDA: nada que hacer'; return;
  end if;
  if coalesce(current_setting('fastlook.confirmar_borrado_fase_b', true), '') <> 'BORRAR_FASE_B' and (
       (to_regclass('public.ubicaciones_solicitudes') is not null and exists (select 1 from public.ubicaciones_solicitudes))
    or exists (select 1 from public.ubicaciones_reportes where tipo in ('ESPACIO_LLENO', 'PRODUCTO_NUEVO', 'NECESITO_AYUDA'))
    or exists (select 1 from public.ubicaciones where referencia_3d is not null)) then
    raise exception 'FASE_B_CON_DATOS: hay solicitudes, reportes nuevos o vínculos con el mapa; exporta y confirma (ver encabezado)';
  end if;
end $$;
update public.ubicaciones_reportes set tipo = 'OTRO', comentario = left(concat_ws(' · ', tipo, comentario), 1000) where tipo in ('ESPACIO_LLENO', 'PRODUCTO_NUEVO', 'NECESITO_AYUDA');
update public.ubicaciones set referencia_3d = null where referencia_3d is not null;
delete from public.ubicaciones_historial where entidad = 'SOLICITUD';
alter table public.ubicaciones_historial drop constraint if exists ubicaciones_historial_entidad_check;
alter table public.ubicaciones_historial add constraint ubicaciones_historial_entidad_check check (entidad in ('UBICACION', 'ASIGNACION', 'ALIAS', 'REPORTE'));
alter table public.ubicaciones_reportes drop constraint if exists ubicaciones_reportes_tipo_check;
alter table public.ubicaciones_reportes add constraint ubicaciones_reportes_tipo_check check (tipo in ('UBICACION_INCORRECTA', 'NO_LOCALIZADO', 'OTRO'));
drop function if exists public.finalizar_solicitud_busqueda(uuid, boolean, text);
drop function if exists public.responder_solicitud_busqueda(uuid, text, text, integer, uuid);
drop function if exists public.registrar_evidencia_solicitud(uuid, text, text);
drop function if exists public.liberar_solicitud_busqueda(uuid);
drop function if exists public.aceptar_solicitud_busqueda(uuid);
drop function if exists public.contar_tareas_ubicaciones();
drop function if exists public.obtener_tareas_ubicaciones();
drop function if exists public.crear_solicitud_busqueda(jsonb);
do $$ begin
  if to_regclass('public.ubicaciones_solicitudes') is not null then
    drop function if exists public._json_solicitud(public.ubicaciones_solicitudes);
    drop function if exists public._solicitud_visible(public.ubicaciones_solicitudes, uuid);
  end if;
end $$;
drop table if exists public.ubicaciones_solicitudes_destinatarios;
drop table if exists public.ubicaciones_solicitudes;
drop function if exists public.registrar_acomodo(uuid, uuid, integer);
drop function if exists public.vincular_ubicacion_3d(uuid, jsonb);
drop function if exists public._referencia_3d_valida(jsonb);
-- reportar_ubicacion vuelve a la versión de Fase A (sólo los tres motivos originales).
create or replace function public.reportar_ubicacion(p_producto_id uuid, p_ubicacion_id uuid, p_tipo text, p_comentario text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $f$
declare v_actor uuid; v_id uuid;
begin
  v_actor := public._usuario_ubicaciones();
  if p_tipo is null or p_tipo not in ('UBICACION_INCORRECTA', 'NO_LOCALIZADO', 'OTRO') then raise exception using errcode = '22023', message = 'TIPO_INVALIDO: Tipo de reporte no válido.'; end if;
  if char_length(p_comentario) > 1000 then raise exception using errcode = '22023', message = 'COMENTARIO_LARGO: Máximo 1000 caracteres.'; end if;
  if p_producto_id is null and p_ubicacion_id is null then raise exception using errcode = '22023', message = 'SIN_REFERENCIA: Indica el producto o la ubicación.'; end if;
  if p_producto_id is not null and not exists (select 1 from public.productos where id = p_producto_id) then raise exception using errcode = 'P0002', message = 'PRODUCTO_INVALIDO: El producto no existe.'; end if;
  if p_ubicacion_id is not null and not exists (select 1 from public.ubicaciones where id = p_ubicacion_id and activa) then raise exception using errcode = 'P0002', message = 'UBICACION_INVALIDA: La ubicación no existe.'; end if;
  select id into v_id from public.ubicaciones_reportes where estado = 'ABIERTO' and creado_por = v_actor and tipo = p_tipo
    and producto_id is not distinct from p_producto_id and ubicacion_id is not distinct from p_ubicacion_id;
  if v_id is not null then return jsonb_build_object('ok', true, 'id', v_id, 'duplicado', true); end if;
  insert into public.ubicaciones_reportes (producto_id, ubicacion_id, tipo, comentario, creado_por)
  values (p_producto_id, p_ubicacion_id, p_tipo, nullif(btrim(p_comentario), ''), v_actor) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $f$;
revoke all on function public.reportar_ubicacion(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.reportar_ubicacion(uuid, uuid, text, text) to authenticated;
commit;
