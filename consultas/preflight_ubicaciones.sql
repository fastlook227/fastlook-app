-- SOLO LECTURA. Antes de fastlook_ubicaciones.sql. Las filas con ok = false detienen la instalación.
-- Las filas «(informativo)» muestran objetos previos con nombres parecidos: si aparece alguno inesperado, NO instalar.
select control, ok, detalle from (values
  ('KIKEADMIN configurado, activo y Admin', to_regclass('public.configuracion_kikeadmin') is not null
    and exists (select 1 from public.configuracion_kikeadmin c join public.usuarios u on u.id = c.usuario_id where c.id and u.activo and u.rol = 'Admin'),
    (select string_agg(u.nombre || case when u.activo then '' else ' · INACTIVO' end, ', ') from public.configuracion_kikeadmin c join public.usuarios u on u.id = c.usuario_id)),
  ('productos.id es uuid (las asignaciones lo referencian)', exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'productos' and column_name = 'id' and data_type = 'uuid'), null::text),
  ('productos.archivado existe', exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'productos' and column_name = 'archivado'), null),
  ('gen_random_uuid disponible', to_regprocedure('gen_random_uuid()') is not null, null),
  ('Storage disponible y sin bucket «ubicaciones» previo (o el de esta migración, privado)', to_regclass('storage.buckets') is not null
    and not exists (select 1 from storage.buckets where id = 'ubicaciones' and public), (select string_agg(id || case when public then ' (PÚBLICO)' else '' end, ', ') from storage.buckets where id = 'ubicaciones')),
  ('sin tablas ubicaciones* ajenas a esta migración', not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') and (c.relname like 'ubicacion%' or c.relname = 'productos_alias')
      and c.relname not in ('ubicaciones', 'ubicaciones_productos', 'ubicaciones_reportes', 'ubicaciones_historial', 'productos_alias')), null),
  ('(informativo) tablas existentes de esta migración (reinstalación)', true,
    (select string_agg(c.relname || ' (' || coalesce(c.reltuples::bigint, 0) || ' filas aprox.)', ', ') from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname in ('ubicaciones', 'ubicaciones_productos', 'ubicaciones_reportes', 'ubicaciones_historial', 'productos_alias'))),
  ('(informativo) funciones con «ubicacion» en el nombre', true,
    (select string_agg(p.oid::regprocedure::text, ', ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname ilike '%ubicacion%')),
  ('(informativo) productos con texto en la columna anterior «ubicacion» (no se toca)', true,
    (select count(*)::text || ' de ' || (select count(*) from public.productos)::text from public.productos where nullif(btrim(ubicacion), '') is not null))
) v(control, ok, detalle);
