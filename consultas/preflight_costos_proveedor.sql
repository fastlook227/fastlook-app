-- SOLO LECTURA. Ejecutar en Production ANTES de fastlook_costos_proveedor_protegidos.sql. Todas las filas deben dar ok = true.
-- Las filas "(informativo)" no bloquean. Guarda la fila "linea base" para compararla después de la migración.
select control, ok, detalle from (values
  ('pgcrypto disponible en extensions (crypt y gen_salt)', to_regprocedure('extensions.crypt(text,text)') is not null
    and to_regprocedure('extensions.gen_salt(text,integer)') is not null, (select extversion from pg_extension where extname = 'pgcrypto')),
  ('auth.jwt() disponible (claim session_id)', to_regprocedure('auth.jwt()') is not null, null),
  ('Fases B, C, D y E instaladas', (select count(*) = 4 from public.fastlook_migracion_respaldos where migracion = 'venta_flexible_proveedores_v1')
    and (select count(*) = 2 from public.fastlook_migracion_respaldos where migracion = 'catalogo_piloto_seguro_v1')
    and to_regprocedure('public.obtener_revision_importacion_catalogo(uuid)') is not null and to_regprocedure('public._oferta_vigente_catalogo(uuid)') is not null
    and to_regprocedure('public.obtener_sugerencias_precio_admin()') is not null, null),
  ('las dos funciones a reemplazar son las de la Fase D (sin respaldo previo de esta migración)',
    position('precio_venta_override' in pg_get_functiondef('public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure)) > 0
    and position('_costos_proveedor_expira' in pg_get_functiondef('public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure)) = 0
    and position('margen_estimado_pct' in pg_get_functiondef('public.obtener_sugerencias_precio_admin()'::regprocedure)) > 0
    and position('_costos_proveedor_expira' in pg_get_functiondef('public.obtener_sugerencias_precio_admin()'::regprocedure)) = 0
    and not exists (select 1 from public.fastlook_migracion_respaldos where migracion = 'costos_proveedor_protegidos_v1'),
    'md5 catálogo=' || md5(pg_get_functiondef('public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure))
    || ' sugerencias=' || md5(pg_get_functiondef('public.obtener_sugerencias_precio_admin()'::regprocedure))),
  ('sin objetos previos de esta migración', to_regclass('public.costos_proveedor_config') is null and to_regclass('public.costos_proveedor_permisos') is null
    and to_regclass('public.costos_proveedor_intentos') is null and to_regclass('public.costos_proveedor_eventos') is null
    and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public' where p.proname like '%costos_proveedor%'), null),
  ('costos sin lectura directa para anon/authenticated (Fase E)', not has_table_privilege('authenticated', 'public.catalogo_ofertas', 'SELECT')
    and not has_table_privilege('anon', 'public.catalogo_ofertas', 'SELECT') and not has_table_privilege('authenticated', 'public.historial_precios_catalogo', 'SELECT')
    and not has_table_privilege('authenticated', 'public.catalogo_importacion_revision', 'SELECT')
    and not has_column_privilege('authenticated', 'public.ventas_catalogo_proveedores', 'costo_unitario', 'SELECT')
    and not has_column_privilege('authenticated', 'public.devoluciones_externas_detalle', 'costo_unitario', 'SELECT')
    and not has_function_privilege('authenticated', 'public._oferta_vigente_catalogo(uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public._evidencia_precio_candidato()', 'EXECUTE'), null),
  ('devoluciones: existen las 9 columnas que leerá el frontend y las 2 de costo que se retiran',
    (select count(*) = 11 from information_schema.columns where table_schema = 'public' and table_name = 'devoluciones'
      and column_name in ('id','ticket_id','folio','total_devuelto','metodo_pago','motivo','motivo_otro','usuario_nombre','created_at','costo_revertido','utilidad_revertida'))
    and (select relrowsecurity from pg_class where oid = 'public.devoluciones'::regclass),
    'authenticated SELECT por tabla=' || has_table_privilege('authenticated', 'public.devoluciones', 'SELECT')::text),
  ('(informativo) columnas de costo/ganancia legibles hoy por authenticated', true, (select string_agg(c.table_name || '.' || c.column_name, ', ' order by 1)
    from information_schema.columns c where c.table_schema = 'public' and c.column_name ~ '(costo|ganancia|utilidad|margen)'
      and has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'SELECT'))),
  ('usuarios.correo existe (autorización por correo del Admin)', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'usuarios' and column_name = 'correo'), null),
  ('se ejecuta como dueño de las funciones a reemplazar', (select bool_and(pg_has_role(current_user, p.proowner, 'USAGE')) from pg_proc p
      where p.oid in ('public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure, 'public.obtener_sugerencias_precio_admin()'::regprocedure)), current_user::text),
  ('(informativo) Admins activos', true, (select count(*)::text from public.usuarios where activo and rol = 'Admin')),
  ('linea base (debe ser idéntica tras la migración)', true, (select concat_ws(' | ', 'productos=' || count(*), 'stock_total=' || coalesce(sum(stock), 0), 'precio_total=' || coalesce(sum(precio), 0),
      'catalogo=' || (select count(*) from public.catalogo_productos), 'ofertas=' || (select count(*) from public.catalogo_ofertas),
      'ventas=' || (select count(*) from public.ventas), 'externas=' || (select count(*) from public.ventas_catalogo_proveedores), 'tickets=' || (select count(*) from public.ventas_tickets),
      'devoluciones=' || (select count(*) from public.devoluciones), 'movimientos=' || (select count(*) from public.movimientos_inventario)) from public.productos))
) v(control, ok, detalle);
