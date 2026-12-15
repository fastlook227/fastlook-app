-- SOLO LECTURA. Después de fastlook_ubicaciones_asignar_admin.sql: todas las filas deben salir ok = true.
select control, ok from (values
  ('las dos funciones existen, SECURITY DEFINER y con search_path vacío', (select count(*) = 2 and bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('asignar_lugar_producto', '_admin_ubicaciones'))),
  ('authenticated ejecuta asignar_lugar_producto; anon no', has_function_privilege('authenticated', 'public.asignar_lugar_producto(uuid,uuid)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.asignar_lugar_producto(uuid,uuid)', 'EXECUTE')),
  ('la interna _admin_ubicaciones no se expone', not has_function_privilege('authenticated', 'public._admin_ubicaciones()', 'EXECUTE')
    and not has_function_privilege('anon', 'public._admin_ubicaciones()', 'EXECUTE')),
  ('no escribe en productos ni en ubicaciones; sólo inserta asignaciones (sin update/delete)', (select p.prosrc !~* '(update|insert\s+into|delete\s+from)\s+public\.(productos|ubicaciones)\M'
    and p.prosrc !~* '(update|delete\s+from)\s+public\.ubicaciones_productos' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'asignar_lugar_producto')),
  ('las tablas siguen sin acceso directo', not exists (select 1 from unnest(array['public.ubicaciones', 'public.ubicaciones_productos']) t, unnest(array['anon', 'authenticated']) r,
    unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p where has_table_privilege(r, t, p))),
  ('las funciones de KIKEADMIN siguen exigiendo KIKEADMIN', (select bool_and(p.prosrc like '%_kikeadmin_ubicaciones()%') from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('asignar_producto_ubicacion', 'quitar_producto_ubicacion', 'mover_producto_ubicacion', 'guardar_ubicacion', 'cambiar_estado_ubicacion'))),
  ('una sola principal por producto', not exists (select 1 from public.ubicaciones_productos where rol = 'PRINCIPAL' group by producto_id having count(*) > 1)),
  ('ambas funciones nuevas comparten propietario con las RPCs existentes de ubicaciones (SECURITY DEFINER coherente)',
    (select count(distinct p.proowner) = 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('asignar_lugar_producto', '_admin_ubicaciones', '_usuario_ubicaciones', 'asignar_producto_ubicacion')))
) v(control, ok);
