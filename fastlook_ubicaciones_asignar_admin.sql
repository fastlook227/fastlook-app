-- FAST LOOK 3D · «Asignar lugar» para Admin. Ejecución manual (Supabase SQL Editor), atómica y repetible.
-- Requiere fastlook_ubicaciones.sql. ANTES: consultas/preflight_ubicaciones_asignar_admin.sql.
-- DESPUÉS: consultas/verificacion_ubicaciones_asignar_admin.sql. Reversión: fastlook_ubicaciones_asignar_admin_rollback.sql.
--   · Sólo AGREGA dos funciones. No cambia tablas, RLS, ni las funciones existentes (KIKEADMIN sigue igual).
--   · Un Admin activo asigna un producto SIN ubicación activa a un COMPARTIMENTO activo existente. Nada más:
--     no cambia papeles, no mueve ni reemplaza principales, no toca muebles completos, no edita ni borra.
--   · NO modifica public.productos (ni precio, ni costo, ni stock) ni los ids/vínculos 3D de las ubicaciones.
begin;

do $$
begin
  if to_regprocedure('public._usuario_ubicaciones()') is null or to_regprocedure('public._historial_ubicaciones(text,uuid,uuid,uuid,text,jsonb,jsonb,uuid)') is null
     or to_regclass('public.ubicaciones_productos') is null then
    raise exception 'DEPENDENCIA: instala primero fastlook_ubicaciones.sql';
  end if;
end $$;

-- Usuario activo con rol Admin (KIKEADMIN también lo es).
create or replace function public._admin_ubicaciones()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_actor uuid;
begin
  v_actor := public._usuario_ubicaciones();
  if not exists (select 1 from public.usuarios where id = v_actor and activo = true and rol = 'Admin') then
    raise exception using errcode = '42501', message = 'SOLO_ADMIN: Sólo un administrador asigna lugar a los productos.';
  end if;
  return v_actor;
end $$;

-- Primera ubicación de un producto. Queda como PRINCIPAL; si conserva una principal en una ubicación desactivada (sólo KIKEADMIN la corrige), como SECUNDARIA.
create or replace function public.asignar_lugar_producto(p_producto_id uuid, p_ubicacion_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_rol text; v_nueva public.ubicaciones_productos;
begin
  v_actor := public._admin_ubicaciones();
  if not exists (select 1 from public.productos where id = p_producto_id and archivado is not true) then
    raise exception using errcode = 'P0002', message = 'PRODUCTO_INVALIDO: El producto no existe o está archivado.'; end if;
  if not exists (select 1 from public.ubicaciones where id = p_ubicacion_id and activa and tipo = 'COMPARTIMENTO') then
    raise exception using errcode = 'P0002', message = 'COMPARTIMENTO_INVALIDO: Elige un compartimento activo existente.'; end if;
  -- Serializa con asignar_producto_ubicacion (mismo candado): dos asignaciones simultáneas del mismo producto no se cruzan.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ubicacion-producto:' || p_producto_id::text, 0));
  if exists (select 1 from public.ubicaciones_productos a join public.ubicaciones u on u.id = a.ubicacion_id where a.producto_id = p_producto_id and u.activa) then
    raise exception using errcode = '23505', message = 'YA_TIENE_UBICACION: Este producto ya tiene ubicación. Sólo KIKEADMIN la cambia.'; end if;
  if exists (select 1 from public.ubicaciones_productos where producto_id = p_producto_id and ubicacion_id = p_ubicacion_id) then
    raise exception using errcode = '23505', message = 'YA_ASIGNADO: El producto ya está registrado en ese compartimento.'; end if;
  v_rol := case when exists (select 1 from public.ubicaciones_productos where producto_id = p_producto_id and rol = 'PRINCIPAL') then 'SECUNDARIA' else 'PRINCIPAL' end;
  insert into public.ubicaciones_productos (ubicacion_id, producto_id, rol, notas, created_by, updated_by)
  values (p_ubicacion_id, p_producto_id, v_rol, null, v_actor, v_actor) returning * into v_nueva;
  perform public._historial_ubicaciones('ASIGNACION', v_nueva.id, p_ubicacion_id, p_producto_id, 'ASIGNAR', null, to_jsonb(v_nueva), v_actor);
  return jsonb_build_object('ok', true, 'rol', v_rol);
end $$;

revoke all on function public._admin_ubicaciones(), public.asignar_lugar_producto(uuid, uuid) from public, anon, authenticated;
grant execute on function public.asignar_lugar_producto(uuid, uuid) to authenticated;
commit;
