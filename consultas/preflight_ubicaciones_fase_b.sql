-- SOLO LECTURA. Antes de fastlook_ubicaciones_fase_b.sql. Las filas con ok = false detienen la instalación.
select control, ok, detalle from (values
  ('Fase A instalada (fastlook_ubicaciones.sql)', to_regprocedure('public._kikeadmin_ubicaciones()') is not null and to_regclass('public.ubicaciones_reportes') is not null, null::text),
  ('verificación de Fase A sin pendientes: una sola principal por producto', to_regclass('public.ubicaciones_productos') is not null
    and not exists (select 1 from public.ubicaciones_productos where rol = 'PRINCIPAL' group by producto_id having count(*) > 1), null),
  ('restricción de tipos de reporte con el nombre esperado', exists (select 1 from pg_constraint where conname = 'ubicaciones_reportes_tipo_check'),
    (select string_agg(conname, ', ') from pg_constraint where conrelid = to_regclass('public.ubicaciones_reportes') and contype = 'c')),
  ('restricción de entidades del historial con el nombre esperado', exists (select 1 from pg_constraint where conname = 'ubicaciones_historial_entidad_check'), null),
  ('sin tablas de solicitudes ajenas', not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public'
    and c.relname like 'ubicaciones_solicitud%' and c.relname not in ('ubicaciones_solicitudes', 'ubicaciones_solicitudes_destinatarios')), null),
  ('(informativo) solicitudes existentes (reinstalación)', true, case when to_regclass('public.ubicaciones_solicitudes') is null then 'ninguna (tabla nueva)' else 'la tabla ya existe' end)
) v(control, ok, detalle);
