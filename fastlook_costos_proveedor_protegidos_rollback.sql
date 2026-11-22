-- FAST LOOK · reversión de fastlook_costos_proveedor_protegidos.sql. Atómica; repetible. No toca productos, precios ni ventas.
-- Restaura obtener_catalogo_proveedores y obtener_sugerencias_precio_admin respaldados (Admin vuelve a ver costos sin
-- contraseña, como en la Fase D) y retira las funciones del ojo. Conserva las tablas costos_proveedor_* (hash, intentos,
-- eventos): no tienen permisos para la app y permiten reinstalar sin volver a configurar. Borrado opcional al final.
-- Si la app ya publicada usa el ojo, el botón deja de aparecer (desbloqueo_disponible ausente) y la app sigue funcionando.
begin;
do $$
declare v_def text;
begin
  if (select count(*) from public.fastlook_migracion_respaldos where migracion = 'costos_proveedor_protegidos_v1') <> 2 then
    raise exception 'RESPALDO_INCOMPLETO: se esperaban 2 definiciones originales';
  end if;
  for v_def in select definicion from public.fastlook_migracion_respaldos where migracion = 'costos_proveedor_protegidos_v1' loop
    execute v_def;
  end loop;
end $$;
drop function if exists public.estado_costos_proveedor();
drop function if exists public.desbloquear_costos_proveedor(text);
drop function if exists public.bloquear_costos_proveedor();
drop function if exists public.autorizar_contrasena_costos_proveedor(text);
drop function if exists public.configurar_contrasena_costos_proveedor(text);
drop function if exists public._costos_proveedor_expira();
revoke all on function public.obtener_catalogo_proveedores(text,text,integer,integer) from public, anon;
revoke all on function public.obtener_sugerencias_precio_admin() from public, anon;
grant execute on function public.obtener_catalogo_proveedores(text,text,integer,integer) to authenticated;
grant execute on function public.obtener_sugerencias_precio_admin() to authenticated;
-- Devoluciones vuelve a la lectura por tabla (estado de la Fase B: sólo SELECT para authenticated, con RLS).
revoke select on table public.devoluciones from authenticated;
grant select on table public.devoluciones to authenticated;
commit;
-- Borrado definitivo OPCIONAL (pierde el hash y la bitácora de eventos):
-- drop table if exists public.costos_proveedor_eventos, public.costos_proveedor_intentos, public.costos_proveedor_permisos, public.costos_proveedor_config;
