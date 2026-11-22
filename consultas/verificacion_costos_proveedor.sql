-- SOLO LECTURA. Ejecutar en Production DESPUÉS de fastlook_costos_proveedor_protegidos.sql.
-- BLOQUE 1: todas las filas deben dar ok = true (las "(informativo)" no bloquean).
select control, ok, detalle from (values
  ('tablas del ojo con RLS y sin ningún permiso para anon/authenticated', (select count(*) = 4 and bool_and(c.relrowsecurity) from pg_class c
      where c.oid in ('public.costos_proveedor_config'::regclass, 'public.costos_proveedor_permisos'::regclass, 'public.costos_proveedor_intentos'::regclass, 'public.costos_proveedor_eventos'::regclass))
    and not exists (select 1 from unnest(array['public.costos_proveedor_config','public.costos_proveedor_permisos','public.costos_proveedor_intentos','public.costos_proveedor_eventos']) t,
      unnest(array['anon','authenticated']) r, unnest(array['SELECT','INSERT','UPDATE','DELETE']) pr where has_table_privilege(r, t, pr)), null),
  ('funciones SECURITY DEFINER con search_path vacío', (select count(*) = 8 and bool_and(p.prosecdef) and bool_and(p.proconfig @> array['search_path=""']) from pg_proc p
      where p.oid in ('public._costos_proveedor_expira()'::regprocedure, 'public.estado_costos_proveedor()'::regprocedure, 'public.desbloquear_costos_proveedor(text)'::regprocedure,
        'public.bloquear_costos_proveedor()'::regprocedure, 'public.autorizar_contrasena_costos_proveedor(text)'::regprocedure, 'public.configurar_contrasena_costos_proveedor(text)'::regprocedure,
        'public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure, 'public.obtener_sugerencias_precio_admin()'::regprocedure)), null),
  ('authenticated ejecuta sólo las funciones públicas; nunca el permiso interno ni la autorización',
    has_function_privilege('authenticated', 'public.estado_costos_proveedor()', 'EXECUTE') and has_function_privilege('authenticated', 'public.desbloquear_costos_proveedor(text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.bloquear_costos_proveedor()', 'EXECUTE') and has_function_privilege('authenticated', 'public.configurar_contrasena_costos_proveedor(text)', 'EXECUTE')
    and has_function_privilege('authenticated', 'public.obtener_catalogo_proveedores(text,text,integer,integer)', 'EXECUTE') and has_function_privilege('authenticated', 'public.obtener_sugerencias_precio_admin()', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public._costos_proveedor_expira()', 'EXECUTE') and not has_function_privilege('authenticated', 'public.autorizar_contrasena_costos_proveedor(text)', 'EXECUTE'), null),
  ('anon no ejecuta ninguna', not exists (select 1 from unnest(array['public._costos_proveedor_expira()','public.estado_costos_proveedor()','public.desbloquear_costos_proveedor(text)',
      'public.bloquear_costos_proveedor()','public.autorizar_contrasena_costos_proveedor(text)','public.configurar_contrasena_costos_proveedor(text)',
      'public.obtener_catalogo_proveedores(text,text,integer,integer)','public.obtener_sugerencias_precio_admin()']) f where has_function_privilege('anon', f, 'EXECUTE')), null),
  ('catálogo y sugerencias consultan el permiso', position('_costos_proveedor_expira' in pg_get_functiondef('public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure)) > 0
    and position('_costos_proveedor_expira' in pg_get_functiondef('public.obtener_sugerencias_precio_admin()'::regprocedure)) > 0
    and position('precio_venta_override' in pg_get_functiondef('public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure)) > 0, null),
  ('respaldo de los 2 originales para la reversión', (select count(*) = 2 from public.fastlook_migracion_respaldos where migracion = 'costos_proveedor_protegidos_v1')
    and not exists (select 1 from public.fastlook_migracion_respaldos where migracion = 'costos_proveedor_protegidos_v1' and definicion like '%_costos_proveedor_expira%'), null),
  ('controles de la Fase E intactos', not has_table_privilege('authenticated', 'public.catalogo_ofertas', 'SELECT')
    and not has_column_privilege('authenticated', 'public.ventas_catalogo_proveedores', 'costo_unitario', 'SELECT')
    and not has_column_privilege('authenticated', 'public.devoluciones_externas_detalle', 'costo_unitario', 'SELECT')
    and not has_function_privilege('authenticated', 'public._oferta_vigente_catalogo(uuid)', 'EXECUTE'), null),
  ('devoluciones: authenticated lee las columnas del frontend pero no costo_revertido ni utilidad_revertida',
    not has_column_privilege('authenticated', 'public.devoluciones', 'costo_revertido', 'SELECT') and not has_column_privilege('authenticated', 'public.devoluciones', 'utilidad_revertida', 'SELECT')
    and (select bool_and(has_column_privilege('authenticated', 'public.devoluciones', c, 'SELECT')) from unnest(array['id','ticket_id','folio','total_devuelto','metodo_pago','motivo','motivo_otro','usuario_nombre','created_at']) c), null),
  ('(informativo) columnas de costo/ganancia aún legibles por authenticated (inventario propio)', true, (select string_agg(c.table_name || '.' || c.column_name, ', ' order by 1)
    from information_schema.columns c where c.table_schema = 'public' and c.column_name ~ '(costo|ganancia|utilidad|margen)'
      and has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'SELECT'))),
  ('(informativo) contraseña configurada', true, (select case when hash is null then 'NO: el ojo no aparece y los costos siguen ocultos' else 'sí (bcrypt cost ' || substr(hash, 5, 2) || ')' end from public.costos_proveedor_config)),
  ('(informativo) permisos vigentes / usuarios bloqueados', true, (select count(*) from public.costos_proveedor_permisos where expira > now())::text || ' / '
    || (select count(*) from public.costos_proveedor_intentos where bloqueado_hasta > now())::text),
  ('linea base (debe ser idéntica a la del preflight)', true, (select concat_ws(' | ', 'productos=' || count(*), 'stock_total=' || coalesce(sum(stock), 0), 'precio_total=' || coalesce(sum(precio), 0),
      'catalogo=' || (select count(*) from public.catalogo_productos), 'ofertas=' || (select count(*) from public.catalogo_ofertas),
      'ventas=' || (select count(*) from public.ventas), 'externas=' || (select count(*) from public.ventas_catalogo_proveedores), 'tickets=' || (select count(*) from public.ventas_tickets),
      'devoluciones=' || (select count(*) from public.devoluciones), 'movimientos=' || (select count(*) from public.movimientos_inventario)) from public.productos))
) v(control, ok, detalle);

-- BLOQUE 2 (ejecútalo aparte, completo): simula llamadas directas a Supabase como Vendedor y como Admin SIN permiso.
-- Termina en ROLLBACK: no escribe nada. Éxito = "Success. No rows returned"; cualquier fuga aborta con FUGA_*.
begin;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'session_id', 'verificacion-vendedor')::text, true),
       set_config('request.jwt.claim.sub', id::text, true) from public.usuarios where activo and rol = 'Vendedor' order by id limit 1;
set local role authenticated;
do $$
declare v jsonb;
begin
  if auth.uid() is null then raise notice 'Sin Vendedor activo: se omite.'; return; end if;
  v := public.obtener_catalogo_proveedores('', null, 100, 0);
  if jsonb_path_exists(v, '$.productos[*].ofertas[*]') or jsonb_path_exists(v, '$.productos[*].precio_venta_sugerido ? (@ != null)')
     or jsonb_path_exists(v, '$.proveedores[*].nivel_compra ? (@ != null)') or (v->>'costos_visibles')::boolean then raise exception 'FUGA_VENDEDOR_CATALOGO'; end if;
  begin perform public.desbloquear_costos_proveedor('x'); raise exception 'FUGA_VENDEDOR_DESBLOQUEA'; exception when insufficient_privilege then null; end;
  begin perform public.obtener_sugerencias_precio_admin(); raise exception 'FUGA_VENDEDOR_SUGERENCIAS'; exception when insufficient_privilege then null; end;
  begin perform public._costos_proveedor_expira(); raise exception 'FUGA_VENDEDOR_PERMISO_INTERNO'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.catalogo_ofertas limit 1; raise exception 'FUGA_VENDEDOR_OFERTAS'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.costos_proveedor_config limit 1; raise exception 'FUGA_VENDEDOR_HASH'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.costos_proveedor_permisos limit 1; raise exception 'FUGA_VENDEDOR_PERMISOS'; exception when insufficient_privilege then null; end;
  begin perform costo_unitario from public.ventas_catalogo_proveedores limit 1; raise exception 'FUGA_VENDEDOR_COSTO_VENTA'; exception when insufficient_privilege then null; end;
  begin perform costo_revertido from public.devoluciones limit 1; raise exception 'FUGA_VENDEDOR_COSTO_DEVOLUCION'; exception when insufficient_privilege then null; end;
  perform id, folio, total_devuelto, metodo_pago, motivo, usuario_nombre from public.devoluciones limit 1;  -- lo que usa la app sigue legible
  raise notice 'Vendedor: sin acceso a costos.';
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated', 'session_id', 'verificacion-admin-sin-permiso')::text, true),
       set_config('request.jwt.claim.sub', id::text, true) from public.usuarios where activo and rol = 'Admin' order by id limit 1;
set local role authenticated;
do $$
declare v jsonb;
begin
  v := public.obtener_catalogo_proveedores('', null, 100, 0);
  if jsonb_path_exists(v, '$.productos[*].ofertas[*]') or jsonb_path_exists(v, '$.productos[*].precio_venta_sugerido ? (@ != null)')
     or jsonb_path_exists(v, '$.proveedores[*].nivel_compra ? (@ != null)') or (v->>'costos_visibles')::boolean then raise exception 'FUGA_ADMIN_SIN_PERMISO_CATALOGO'; end if;
  if jsonb_path_exists(public.obtener_sugerencias_precio_admin(), '$[*] ? (@.tipo == "externo" && (@.costo != null || @.margen_estimado_pct != null))') then raise exception 'FUGA_ADMIN_SIN_PERMISO_SUGERENCIAS'; end if;
  begin perform 1 from public.costos_proveedor_config limit 1; raise exception 'FUGA_ADMIN_HASH'; exception when insufficient_privilege then null; end;
  begin perform public.autorizar_contrasena_costos_proveedor('x'); raise exception 'FUGA_ADMIN_AUTORIZA'; exception when insufficient_privilege then null; end;
  raise notice 'Admin sin permiso: sin costos.';
end $$;
rollback;
