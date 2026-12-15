-- SOLO LECTURA. Antes de fastlook_ubicaciones_asignar_admin.sql. Las filas con ok = false detienen la instalación.
select control, ok, detalle from (values
  ('ubicaciones instaladas (fastlook_ubicaciones.sql)', to_regprocedure('public._usuario_ubicaciones()') is not null
    and to_regprocedure('public._historial_ubicaciones(text,uuid,uuid,uuid,text,jsonb,jsonb,uuid)') is not null and to_regclass('public.ubicaciones_productos') is not null, null::text),
  ('una sola principal por producto', to_regclass('public.ubicaciones_productos') is not null
    and not exists (select 1 from public.ubicaciones_productos where rol = 'PRINCIPAL' group by producto_id having count(*) > 1), null),
  ('sin funciones con el mismo nombre y otra firma', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
    and p.proname in ('asignar_lugar_producto', '_admin_ubicaciones') and pg_get_function_identity_arguments(p.oid) not in ('p_producto_id uuid, p_ubicacion_id uuid', '')),
    (select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('asignar_lugar_producto', '_admin_ubicaciones'))),
  ('(informativo) administradores activos', true, (select count(*)::text from public.usuarios where rol = 'Admin' and activo)),
  ('(informativo) compartimentos activos', true, (select count(*)::text from public.ubicaciones where tipo = 'COMPARTIMENTO' and activa)),
  ('(informativo) ya instalada (reinstalación)', true, case when to_regprocedure('public.asignar_lugar_producto(uuid,uuid)') is null then 'no' else 'sí' end)
) v(control, ok, detalle);
