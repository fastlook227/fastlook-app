-- SOLO LECTURA. Ejecutar en Production DESPUÉS de fastlook_costos_contrasena_8.sql. Todas las filas deben dar ok = true.
with f as (select pg_get_functiondef('public.configurar_contrasena_costos_proveedor(text)'::regprocedure) d)
select control, ok, detalle from f, lateral (values
  ('mínimo 8 y máximo 200', position('length(p_nueva) < 8 ' in d) > 0 and position('length(p_nueva) > 200' in d) > 0 and position('< 12' in d) = 0, null),
  ('sigue guardando bcrypt costo 12 y cerrando permisos', position('gen_salt(''bf'', 12)' in d) > 0 and position('delete from public.costos_proveedor_permisos' in d) > 0, null),
  ('sigue exigiendo Admin activo autorizado por el dueño', position('u.rol = ''Admin''' in d) > 0 and position('c.autorizado_hasta > now()' in d) > 0, null),
  ('SECURITY DEFINER con search_path vacío', (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.configurar_contrasena_costos_proveedor(text)'::regprocedure), null),
  ('authenticated ejecuta; anon no', has_function_privilege('authenticated', 'public.configurar_contrasena_costos_proveedor(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.configurar_contrasena_costos_proveedor(text)', 'EXECUTE'), null),
  ('desbloqueo intacto (15 min, 5 fallos)', (select position('interval ''15 minutes''' in x) > 0 and position('v_i.fallos >= 5' in x) > 0
    from pg_get_functiondef('public.desbloquear_costos_proveedor(text)'::regprocedure) x), null)
) t(control, ok, detalle);
