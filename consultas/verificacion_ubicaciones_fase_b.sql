-- SOLO LECTURA. Después de fastlook_ubicaciones_fase_b.sql: todas las filas deben salir ok = true.
select control, ok from (values
  ('tablas de solicitudes con RLS y sin acceso directo', (select count(*) = 2 and bool_and(c.relrowsecurity) from pg_class c
    where c.oid in ('public.ubicaciones_solicitudes'::regclass, 'public.ubicaciones_solicitudes_destinatarios'::regclass))
    and not exists (select 1 from unnest(array['public.ubicaciones_solicitudes', 'public.ubicaciones_solicitudes_destinatarios']) t, unnest(array['anon', 'authenticated']) r,
      unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p where has_table_privilege(r, t, p))),
  ('funciones nuevas SECURITY DEFINER con search_path vacío', (select count(*) = 13 and bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('vincular_ubicacion_3d', 'reportar_ubicacion', 'registrar_acomodo',
      '_solicitud_visible', '_json_solicitud', 'crear_solicitud_busqueda', 'obtener_tareas_ubicaciones', 'contar_tareas_ubicaciones', 'aceptar_solicitud_busqueda',
      'liberar_solicitud_busqueda', 'registrar_evidencia_solicitud', 'responder_solicitud_busqueda', 'finalizar_solicitud_busqueda'))),
  ('las internas no se exponen', not has_function_privilege('authenticated', 'public._json_solicitud(public.ubicaciones_solicitudes)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public._solicitud_visible(public.ubicaciones_solicitudes,uuid)', 'EXECUTE')),
  ('anon no ejecuta ninguna', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
    and (p.proname like '%solicitud%' or p.proname like '%ubicacion%' or p.proname in ('registrar_acomodo', 'contar_tareas_ubicaciones', 'obtener_tareas_ubicaciones'))
    and has_function_privilege('anon', p.oid, 'EXECUTE'))),
  ('nuevos motivos de reporte aceptados', pg_get_constraintdef((select oid from pg_constraint where conname = 'ubicaciones_reportes_tipo_check')) like '%NECESITO_AYUDA%'),
  ('ninguna función nueva escribe en productos', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
    and (p.proname like '%solicitud%' or p.proname in ('registrar_acomodo', 'vincular_ubicacion_3d')) and p.prosrc ~* '(update|insert\s+into|delete\s+from)\s+public\.productos\M')),
  ('solicitudes consistentes: abiertas sin responsable', not exists (select 1 from public.ubicaciones_solicitudes where estado = 'ABIERTA' and aceptada_por is not null)),
  ('referencias 3D válidas', not exists (select 1 from public.ubicaciones where not public._referencia_3d_valida(referencia_3d)))
) v(control, ok);
