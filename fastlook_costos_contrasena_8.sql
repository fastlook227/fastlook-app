-- FAST LOOK · contraseña del botón de ojo: mínimo 8 caracteres (antes 12). Ejecución manual; atómica; repetible.
-- Requiere fastlook_costos_proveedor_protegidos.sql. Sólo reemplaza configurar_contrasena_costos_proveedor(text).
-- No cambia el hash guardado, el bcrypt costo 12, el permiso de 15 min, el bloqueo tras 5 fallos ni quién puede configurar.
-- Preflight: consultas/preflight_costos_contrasena_8.sql · Verificación: consultas/verificacion_costos_contrasena_8.sql
-- Reversión: fastlook_costos_contrasena_8_rollback.sql
begin;
create or replace function public.configurar_contrasena_costos_proveedor(p_nueva text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if not exists (select 1 from public.usuarios u where u.id = v_actor and u.activo = true and u.rol = 'Admin')
     or not exists (select 1 from public.costos_proveedor_config c where c.autorizado_usuario = v_actor and c.autorizado_hasta > now()) then
    raise exception using errcode = '42501', message = 'SIN_AUTORIZACION: Pide al dueño que autorice el cambio desde Supabase.';
  end if;
  if p_nueva is null or length(p_nueva) < 8 or length(p_nueva) > 200 then
    raise exception using errcode = '22023', message = 'CONTRASENA_INVALIDA: Usa entre 8 y 200 caracteres.';
  end if;
  update public.costos_proveedor_config set hash = extensions.crypt(p_nueva, extensions.gen_salt('bf', 12)),
    autorizado_usuario = null, autorizado_hasta = null, actualizado_at = now() where id;
  delete from public.costos_proveedor_permisos where true;  -- "where" explícito: compatible con pg_safeupdate
  insert into public.costos_proveedor_eventos (usuario_id, evento) values (v_actor, 'CONTRASENA_CONFIGURADA');
  return jsonb_build_object('ok', true);
end $$;
-- create or replace conserva dueño y permisos; se reafirman por claridad.
revoke all on function public.configurar_contrasena_costos_proveedor(text) from public, anon;
grant execute on function public.configurar_contrasena_costos_proveedor(text) to authenticated;

commit;
