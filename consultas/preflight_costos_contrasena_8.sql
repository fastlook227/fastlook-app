-- SOLO LECTURA. Ejecutar en Production ANTES de fastlook_costos_contrasena_8.sql. Todas las filas deben dar ok = true.
select control, ok, detalle from (values
  ('fastlook_costos_proveedor_protegidos.sql instalada', to_regclass('public.costos_proveedor_config') is not null
    and to_regprocedure('public.configurar_contrasena_costos_proveedor(text)') is not null and to_regprocedure('public.desbloquear_costos_proveedor(text)') is not null, null),
  ('la función actual exige 12 (o ya 8: repetición)', pg_get_functiondef('public.configurar_contrasena_costos_proveedor(text)'::regprocedure) ~ 'length\(p_nueva\) < (12|8) ',
    md5(pg_get_functiondef('public.configurar_contrasena_costos_proveedor(text)'::regprocedure))),
  ('authenticated ejecuta; anon no', has_function_privilege('authenticated', 'public.configurar_contrasena_costos_proveedor(text)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.configurar_contrasena_costos_proveedor(text)', 'EXECUTE'), null),
  ('pgcrypto disponible', to_regprocedure('extensions.crypt(text,text)') is not null and to_regprocedure('extensions.gen_salt(text,integer)') is not null, null),
  ('(informativo) contraseña ya configurada', true, (select case when hash is null then 'no' else 'sí' end from public.costos_proveedor_config where id))
) t(control, ok, detalle);
