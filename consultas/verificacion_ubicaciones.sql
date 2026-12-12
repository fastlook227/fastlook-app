-- SOLO LECTURA. Después de fastlook_ubicaciones.sql: todas las filas deben salir ok = true.
select control, ok from (values
  ('cinco tablas creadas con RLS', (select count(*) = 5 and bool_and(c.relrowsecurity) from pg_class c where c.oid in ('public.ubicaciones'::regclass,
    'public.ubicaciones_productos'::regclass, 'public.productos_alias'::regclass, 'public.ubicaciones_reportes'::regclass, 'public.ubicaciones_historial'::regclass))),
  ('sin acceso directo a las tablas para anon ni authenticated', not exists (
    select 1 from unnest(array['public.ubicaciones', 'public.ubicaciones_productos', 'public.productos_alias', 'public.ubicaciones_reportes', 'public.ubicaciones_historial']) t,
      unnest(array['anon', 'authenticated']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p where has_table_privilege(r, t, p))),
  ('sin políticas en las tablas', not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename in ('ubicaciones', 'ubicaciones_productos', 'productos_alias', 'ubicaciones_reportes', 'ubicaciones_historial'))),
  ('funciones SECURITY DEFINER con search_path vacío', (select count(*) = 16 and bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('_usuario_ubicaciones', '_es_kikeadmin_ubicaciones',
      '_kikeadmin_ubicaciones', '_historial_ubicaciones', 'obtener_panel_ubicaciones', 'obtener_historial_ubicaciones', 'guardar_ubicacion', 'cambiar_estado_ubicacion',
      'asignar_producto_ubicacion', 'quitar_producto_ubicacion', 'mover_producto_ubicacion', 'guardar_alias_producto', 'registrar_foto_ubicacion',
      'confirmar_producto_ubicacion', 'reportar_ubicacion', 'resolver_reporte_ubicacion'))),
  ('authenticated ejecuta las 12 RPC y ninguna interna', has_function_privilege('authenticated', 'public.obtener_panel_ubicaciones()', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.guardar_ubicacion(uuid,integer,jsonb)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.confirmar_producto_ubicacion(uuid,uuid)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.reportar_ubicacion(uuid,uuid,text,text)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public._kikeadmin_ubicaciones()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public._historial_ubicaciones(text,uuid,uuid,uuid,text,jsonb,jsonb,uuid)', 'EXECUTE')),
  ('anon no ejecuta ninguna', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like '%ubicacion%' and has_function_privilege('anon', p.oid, 'EXECUTE'))),
  ('una sola ubicación principal por producto', to_regclass('public.ubicaciones_productos_principal_uidx') is not null
    and not exists (select 1 from public.ubicaciones_productos where rol = 'PRINCIPAL' group by producto_id having count(*) > 1)),
  ('bucket «ubicaciones» privado, 1.5 MB, sólo WebP/JPEG', exists (select 1 from storage.buckets where id = 'ubicaciones' and not public
    and file_size_limit = 1500000 and allowed_mime_types @> array['image/webp', 'image/jpeg'] and cardinality(allowed_mime_types) = 2)),
  ('ninguna función nueva escribe en productos', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like '%ubicacion%' or p.proname = 'guardar_alias_producto') and p.prosrc ~* '(update|insert\s+into|delete\s+from)\s+public\.productos\M')),
  ('ninguna asignación en ubicación inactiva', not exists (select 1 from public.ubicaciones_productos a join public.ubicaciones u on u.id = a.ubicacion_id where not u.activa)),
  ('KIKEADMIN sigue configurado y activo', exists (select 1 from public.configuracion_kikeadmin c join public.usuarios u on u.id = c.usuario_id where c.id and u.activo and u.rol = 'Admin'))
) v(control, ok);
