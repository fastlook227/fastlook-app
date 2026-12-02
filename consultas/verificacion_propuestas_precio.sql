-- SOLO LECTURA. Ejecutar en Production DESPUÉS de fastlook_propuestas_precio.sql. Todas las filas deben dar ok = true.
select control, ok, detalle from (values
  ('tabla con RLS y sin acceso directo desde el navegador', (select relrowsecurity from pg_class where oid = 'public.propuestas_precio_oficial'::regclass)
    and not has_table_privilege('authenticated', 'public.propuestas_precio_oficial', 'SELECT') and not has_table_privilege('authenticated', 'public.propuestas_precio_oficial', 'UPDATE'), null::text),
  ('una propuesta pendiente por persona, artículo y precio', exists (select 1 from pg_indexes where indexname = 'propuestas_precio_pendiente_uidx'), null),
  ('RPC para authenticated; anon sin acceso', (select bool_and(has_function_privilege('authenticated', f, 'EXECUTE') and not has_function_privilege('anon', f, 'EXECUTE'))
    from unnest(array['public.proponer_precio_oficial(text,uuid,numeric,text)', 'public.listar_propuestas_precio()', 'public.revisar_propuesta_precio(uuid,boolean,text)']) f), null),
  ('sólo Admin lista y revisa', position('rol = ''Admin''' in pg_get_functiondef('public.listar_propuestas_precio()'::regprocedure)) > 0
    and position('rol = ''Admin''' in pg_get_functiondef('public.revisar_propuesta_precio(uuid,boolean,text)'::regprocedure)) > 0, null),
  ('aprobar no sobrescribe un precio que cambió', position('PRECIO_CAMBIO' in pg_get_functiondef('public.revisar_propuesta_precio(uuid,boolean,text)'::regprocedure)) > 0, null),
  ('costo externo sólo con el permiso del ojo', position('_costos_proveedor_expira' in pg_get_functiondef('public.listar_propuestas_precio()'::regprocedure)) > 0, null),
  ('auxiliar no invocable desde el navegador', not has_function_privilege('authenticated', 'public._precio_oficial_actual(text,uuid)', 'EXECUTE'), null),
  ('(informativo) propuestas pendientes', true, (select count(*)::text from public.propuestas_precio_oficial where estado = 'PENDIENTE'))
) t(control, ok, detalle);
