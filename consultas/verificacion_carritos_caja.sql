-- SOLO LECTURA. Ejecutar en Production DESPUÉS de fastlook_carritos_caja.sql. Todas las filas deben dar ok = true.
select control, ok, detalle from (values
  ('tabla con RLS y sin acceso directo desde el navegador', (select relrowsecurity from pg_class where oid = 'public.carritos_caja'::regclass)
    and not has_table_privilege('authenticated', 'public.carritos_caja', 'SELECT') and not has_table_privilege('authenticated', 'public.carritos_caja', 'INSERT')
    and not has_table_privilege('anon', 'public.carritos_caja', 'SELECT'), null::text),
  ('clave de envío única (reintentos no duplican)', exists (select 1 from pg_indexes where tablename = 'carritos_caja' and indexdef like '%UNIQUE%(clave_envio)%'), null),
  ('RPC para authenticated; anon sin acceso', (select bool_and(has_function_privilege('authenticated', f, 'EXECUTE') and not has_function_privilege('anon', f, 'EXECUTE'))
    from unnest(array['public.enviar_carrito_caja(uuid,text,jsonb)', 'public.carritos_caja_bandeja()', 'public.tomar_carrito_caja(uuid)', 'public.cerrar_carrito_caja(uuid,text,text)']) f), null),
  ('auxiliares no invocables desde el navegador', not has_function_privilege('authenticated', 'public._usuario_caja_activo()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public._validar_lineas_carrito_caja(jsonb)', 'EXECUTE'), null),
  ('SECURITY DEFINER con search_path vacío', (select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
    where oid in ('public.enviar_carrito_caja(uuid,text,jsonb)'::regprocedure, 'public.carritos_caja_bandeja()'::regprocedure, 'public.tomar_carrito_caja(uuid)'::regprocedure, 'public.cerrar_carrito_caja(uuid,text,text)'::regprocedure)), null),
  ('ninguna función de carritos escribe ventas, tickets, movimientos ni productos', (select bool_and(position('public.ventas' in pg_get_functiondef(oid)) = 0 and position('movimientos_inventario' in pg_get_functiondef(oid)) = 0
    and position('update public.productos' in pg_get_functiondef(oid)) = 0) from pg_proc where proname in ('enviar_carrito_caja', 'carritos_caja_bandeja', 'tomar_carrito_caja', 'cerrar_carrito_caja')), null),
  ('(informativo) carritos pendientes vigentes', true, (select count(*)::text from public.carritos_caja where estado = 'PENDIENTE' and expira_at > now()))
) t(control, ok, detalle);
