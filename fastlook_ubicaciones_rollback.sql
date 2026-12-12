-- FAST LOOK 3D · Reversión de fastlook_ubicaciones.sql. Ejecución manual; atómica; repetible.
-- Elimina SÓLO lo que creó esa migración. No toca productos (ni su columna «ubicacion»), usuarios ni configuracion_kikeadmin.
-- El bucket «ubicaciones» y sus fotos NO se borran aquí (Supabase no permite borrar objetos por SQL): vacíalo y bórralo desde el panel si hace falta.
-- PROTECCIÓN: si ya hay ubicaciones, asignaciones, alias, reportes o historial, se niega. Para borrarlos a propósito, exporta primero
-- (select * de las cinco tablas) y ejecuta en la MISMA sesión, antes de este archivo:
--   set fastlook.confirmar_borrado_ubicaciones = 'BORRAR_UBICACIONES';
begin;

do $$
begin
  if to_regclass('public.ubicaciones') is null and to_regclass('public.ubicaciones_historial') is null and to_regclass('public.productos_alias') is null
     and to_regprocedure('public.obtener_panel_ubicaciones()') is null then
    raise notice 'YA_REVERTIDA: nada que hacer';
    return;
  end if;
  if coalesce(current_setting('fastlook.confirmar_borrado_ubicaciones', true), '') <> 'BORRAR_UBICACIONES' and (
       (to_regclass('public.ubicaciones') is not null and exists (select 1 from public.ubicaciones))
    or (to_regclass('public.ubicaciones_historial') is not null and exists (select 1 from public.ubicaciones_historial))
    or (to_regclass('public.ubicaciones_reportes') is not null and exists (select 1 from public.ubicaciones_reportes))
    or (to_regclass('public.productos_alias') is not null and exists (select 1 from public.productos_alias))) then
    raise exception 'UBICACIONES_CON_DATOS: hay información registrada; exporta y confirma el borrado (ver encabezado)';
  end if;
end $$;

drop function if exists public.obtener_panel_ubicaciones();
drop function if exists public.obtener_historial_ubicaciones();
drop function if exists public.guardar_ubicacion(uuid, integer, jsonb);
drop function if exists public.cambiar_estado_ubicacion(uuid, boolean);
drop function if exists public.asignar_producto_ubicacion(uuid, uuid, text, text);
drop function if exists public.quitar_producto_ubicacion(uuid, uuid);
drop function if exists public.mover_producto_ubicacion(uuid, uuid, uuid);
drop function if exists public.guardar_alias_producto(uuid, text);
drop function if exists public.registrar_foto_ubicacion(uuid, text, text);
drop function if exists public.confirmar_producto_ubicacion(uuid, uuid);
drop function if exists public.reportar_ubicacion(uuid, uuid, text, text);
drop function if exists public.resolver_reporte_ubicacion(uuid, text);
drop function if exists public._historial_ubicaciones(text, uuid, uuid, uuid, text, jsonb, jsonb, uuid);
drop function if exists public._kikeadmin_ubicaciones();
drop function if exists public._es_kikeadmin_ubicaciones();
drop function if exists public._usuario_ubicaciones();
drop table if exists public.ubicaciones_historial;
drop table if exists public.ubicaciones_reportes;
drop table if exists public.ubicaciones_productos;
drop table if exists public.productos_alias;
drop table if exists public.ubicaciones;
commit;
