-- SOLO LECTURA. Ejecutar en Production DESPUÉS de fastlook_buscador_universal.sql. Todas las filas deben dar ok = true.
with f as (select pg_get_functiondef('public.buscar_catalogo_venta(text,text[],integer,integer)'::regprocedure) d)
select control, ok, detalle from f, lateral (values
  ('SECURITY DEFINER con search_path vacío', (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.buscar_catalogo_venta(text,text[],integer,integer)'::regprocedure), null::text),
  ('exige Admin o Vendedor activo', position('u.rol in (''Admin'', ''Vendedor'')' in d) > 0, null),
  ('nunca lee ni devuelve costos u ofertas', position('catalogo_ofertas' in d) = 0 and position('costo' in d) = 0, null),
  ('máximo 50 por página', position('least(coalesce(p_limite, 24), 50)' in d) > 0, null),
  ('authenticated ejecuta; anon no', has_function_privilege('authenticated', 'public.buscar_catalogo_venta(text,text[],integer,integer)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.buscar_catalogo_venta(text,text[],integer,integer)', 'EXECUTE'), null),
  ('la función auxiliar no es invocable desde el navegador', not has_function_privilege('authenticated', 'public._clave_busqueda_catalogo(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public._clave_busqueda_catalogo(text)', 'EXECUTE'), null),
  ('catálogo independiente sin cambios (obtener_catalogo_proveedores con permiso del ojo)',
    position('_costos_proveedor_expira' in pg_get_functiondef('public.obtener_catalogo_proveedores(text,text,integer,integer)'::regprocedure)) > 0, null),
  ('(informativo) artículos activos buscables', true, (select count(*)::text from public.catalogo_productos where activo))
) t(control, ok, detalle);
