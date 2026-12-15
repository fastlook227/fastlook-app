-- FAST LOOK 3D · Reversión de fastlook_ubicaciones_asignar_admin.sql. Ejecución manual; atómica; repetible.
-- Sólo borra las dos funciones. Las asignaciones ya hechas por Admin se CONSERVAN (son filas normales de ubicaciones_productos).
begin;
drop function if exists public.asignar_lugar_producto(uuid, uuid);
drop function if exists public._admin_ubicaciones();
commit;
