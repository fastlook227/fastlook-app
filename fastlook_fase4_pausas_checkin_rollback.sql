-- FAST LOOK Check In · Fase 4 (pausas) · Reversión.
-- Devuelve registrar_entrada/salida_empleado, cerrar_jornada_abierta_admin y obtener_nomina_checkin a
-- la versión previa (misma firma, sin pausas, lock original `hashtext(usuario_id::text)`), borra los dos
-- RPCs nuevos y la tabla asistencia_pausas. La tabla sólo se borra tras confirmación explícita.
-- Preserva `asistencias`, `asistencias_correcciones` y el resto de los RPCs.
--
-- Uso seguro (dos pasos):
--   1) Ejecutar este archivo. Devuelve las funciones a su estado anterior y elimina los 2 RPCs nuevos.
--      No borra la tabla todavía; las filas quedan intactas para auditoría.
--   2) Si se desea también borrar la tabla y sus datos, antes de volver a ejecutar:
--        set fastlook.confirmar_borrado_pausas = 'BORRAR_PAUSAS';
--      y re-ejecutar este mismo archivo.
-- Advertencia: el rollback restaura `registrar_salida_empleado` y `cerrar_jornada_abierta_admin`
-- a sus versiones previas, que NO cierran pausas activas. Antes del rollback cierra manualmente
-- toda pausa abierta; este archivo avisa en pantalla si quedan pausas abiertas al ejecutarlo.
begin;

-- Aviso informativo: detectar pausas abiertas antes de restaurar las funciones previas.
do $$
declare v_abiertas int;
begin
  if to_regclass('public.asistencia_pausas') is not null then
    select count(*) into v_abiertas from public.asistencia_pausas where fin is null;
    if v_abiertas > 0 then
      raise notice 'ADVERTENCIA: hay % pausa(s) abierta(s) en public.asistencia_pausas. Tras el rollback no habrá RPC para cerrarlas; ciérralas manualmente o aborta la reversión.', v_abiertas;
    end if;
  end if;
end $$;

-- Versión previa de registrar_entrada_empleado (lock original).
create or replace function public.registrar_entrada_empleado(p_usuario_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_ahora timestamptz := clock_timestamp();
  v_fecha date := (v_ahora at time zone 'America/Mexico_City')::date; v_jornada public.asistencias%rowtype;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_usuario_id <> v_actor and not public.es_kikeadmin_nomina() then
    raise exception using errcode = '42501', message = 'ASISTENCIA_AJENA: Sólo puedes registrar tu propia entrada.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_usuario_id::text));
  if not exists (select 1 from public.usuarios where id = p_usuario_id and activo = true and rol in ('Admin', 'Vendedor')) then
    raise exception using errcode = 'P0002', message = 'El empleado no existe o está inactivo.';
  end if;
  select * into v_jornada from public.asistencias where usuario_id = p_usuario_id and salida is null order by entrada desc limit 1 for update;
  if found then
    if v_jornada.fecha = v_fecha then return jsonb_build_object('ok', true, 'idempotente', true, 'id', v_jornada.id, 'accion', 'entrada', 'timestamp', v_jornada.entrada); end if;
    raise exception using errcode = 'P0001', message = 'JORNADA_ABIERTA_EXISTENTE: Existe una jornada anterior abierta.';
  end if;
  select * into v_jornada from public.asistencias where usuario_id = p_usuario_id and fecha = v_fecha limit 1 for update;
  if found then return jsonb_build_object('ok', true, 'idempotente', true, 'id', v_jornada.id, 'accion', 'entrada', 'timestamp', v_jornada.entrada); end if;
  insert into public.asistencias (usuario_id, fecha, entrada, tarifa_normal, tarifa_extra, limite_horas_normales, created_by)
  values (p_usuario_id, v_fecha, v_ahora, 35, 45, 8, v_actor) returning * into v_jornada;
  return jsonb_build_object('ok', true, 'idempotente', false, 'id', v_jornada.id, 'accion', 'entrada', 'timestamp', v_jornada.entrada);
end;
$$;

-- Versión previa de registrar_salida_empleado (sin cierre de pausas, lock original).
create or replace function public.registrar_salida_empleado(p_usuario_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_ahora timestamptz := clock_timestamp(); v_jornada public.asistencias%rowtype;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_usuario_id <> v_actor and not public.es_kikeadmin_nomina() then
    raise exception using errcode = '42501', message = 'ASISTENCIA_AJENA: Sólo puedes registrar tu propia salida.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_usuario_id::text));
  select * into v_jornada from public.asistencias where usuario_id = p_usuario_id and salida is null order by entrada desc limit 1 for update;
  if not found then raise exception using errcode = 'P0002', message = 'No existe una jornada abierta para cerrar.'; end if;
  if (v_jornada.entrada at time zone 'America/Mexico_City')::date < (v_ahora at time zone 'America/Mexico_City')::date then
    raise exception using errcode = 'P0001', message = 'JORNADA_ANTERIOR_REQUIERE_REVISION: Solicita a KIKEADMIN la corrección.';
  end if;
  update public.asistencias set salida = v_ahora, updated_at = v_ahora where id = v_jornada.id;
  return jsonb_build_object('ok', true, 'id', v_jornada.id, 'accion', 'salida', 'timestamp', v_ahora);
end;
$$;

-- Versión previa de cerrar_jornada_abierta_admin (sin cierre de pausas, lock original sobre p_asistencia_id).
create or replace function public.cerrar_jornada_abierta_admin(p_asistencia_id uuid, p_salida timestamptz, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_jornada public.asistencias%rowtype;
begin
  v_actor := public.exigir_admin_checkin();
  if p_salida is null or length(btrim(coalesce(p_motivo, ''))) = 0 then raise exception using errcode = '22023', message = 'La salida y el motivo son obligatorios.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_asistencia_id::text));
  select * into v_jornada from public.asistencias where id = p_asistencia_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'La jornada no existe.'; end if;
  if v_jornada.salida is not null then raise exception using errcode = '23505', message = 'La jornada ya fue cerrada.'; end if;
  if p_salida < v_jornada.entrada then raise exception using errcode = '22007', message = 'La salida no puede ser anterior a la entrada.'; end if;
  if p_salida > clock_timestamp() then raise exception using errcode = '22007', message = 'La salida no puede estar en el futuro.'; end if;
  insert into public.asistencias_correcciones (asistencia_id, salida_anterior, salida_nueva, motivo, corregido_por)
  values (v_jornada.id, v_jornada.salida, p_salida, btrim(p_motivo), v_actor);
  update public.asistencias set salida = p_salida, updated_at = clock_timestamp() where id = v_jornada.id;
  return jsonb_build_object('ok', true, 'id', v_jornada.id, 'salida', p_salida);
end;
$$;

-- Versión previa de obtener_nomina_checkin (sin `pausas` ni `pausas_minutos`).
create or replace function public.obtener_nomina_checkin(p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_es_admin boolean;
  v_hoy date := (statement_timestamp() at time zone 'America/Mexico_City')::date;
  v_empleados jsonb;
  v_porcentaje numeric(5,2);
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta then raise exception using errcode = '22023', message = 'PERIODO_INVALIDO: El periodo no es válido.'; end if;
  if not exists (select 1 from public.usuarios where id = v_actor and activo = true and rol in ('Admin', 'Vendedor')) then
    raise exception using errcode = '42501', message = 'USUARIO_NO_AUTORIZADO: El usuario no está activo.';
  end if;
  v_es_admin := public.es_kikeadmin_nomina();
  select porcentaje into v_porcentaje from public.configuracion_comisiones where id = true;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id, 'nombre', u.nombre, 'rol', u.rol, 'activo', u.activo,
    'jornada', case when actual.id is null then null else jsonb_build_object(
      'id', actual.id, 'fecha', actual.fecha, 'entrada', actual.entrada, 'salida', actual.salida,
      'tarifa_normal', actual.tarifa_normal, 'tarifa_extra', actual.tarifa_extra,
      'limite_horas_normales', actual.limite_horas_normales,
      'es_anterior', (actual.salida is null and actual.fecha < v_hoy)
    ) end,
    'jornadas', coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'fecha', a.fecha, 'entrada', a.entrada, 'salida', a.salida,
      'tarifa_normal', a.tarifa_normal, 'tarifa_extra', a.tarifa_extra,
      'limite_horas_normales', a.limite_horas_normales,
      'es_anterior', (a.salida is null and a.fecha < v_hoy)
    ) order by a.entrada desc) from public.asistencias a where a.usuario_id = u.id and a.fecha between p_desde and p_hasta), '[]'::jsonb),
    'trabajos', coalesce((select jsonb_agg(jsonb_build_object(
      'id', t.id, 'empleado_id', t.empleado_id, 'empleado_nombre', u.nombre, 'descripcion', t.descripcion,
      'fecha', t.fecha, 'importe_mano_obra', t.importe_mano_obra, 'porcentaje_aplicado', t.porcentaje_aplicado,
      'comision', t.comision, 'estado', t.estado, 'created_at', t.created_at,
      'foto_ruta', case when t.foto_expira_at > statement_timestamp() and t.foto_eliminada_at is null then t.foto_ruta else null end,
      'foto_expira_at', t.foto_expira_at, 'foto_eliminada_at', t.foto_eliminada_at
    ) order by t.fecha desc, t.created_at desc) from public.trabajos_mecanicos t where t.empleado_id = u.id and t.fecha between p_desde and p_hasta), '[]'::jsonb)
  ) order by u.nombre), '[]'::jsonb) into v_empleados
  from public.usuarios u
  left join lateral (
    select a.* from public.asistencias a
    where a.usuario_id = u.id and (a.fecha = v_hoy or a.salida is null)
    order by (a.salida is null) desc, a.fecha desc, a.entrada desc limit 1
  ) actual on true
  where u.activo = true and u.rol in ('Admin', 'Vendedor') and (v_es_admin or u.id = v_actor);

  return jsonb_build_object('modo', case when v_es_admin then 'administrador' else 'empleado' end,
    'desde', p_desde, 'hasta', p_hasta, 'porcentaje_actual', v_porcentaje, 'empleados', v_empleados);
end;
$$;

-- Eliminar los RPCs nuevos.
drop function if exists public.iniciar_pausa_empleado(uuid, text);
drop function if exists public.terminar_pausa_empleado(uuid);

-- Borrado opcional de la tabla: sólo con confirmación explícita.
do $$
declare v_confirm text;
begin
  begin
    v_confirm := current_setting('fastlook.confirmar_borrado_pausas', true);
  exception when others then v_confirm := null;
  end;
  if v_confirm = 'BORRAR_PAUSAS' then
    drop index if exists public.asistencia_pausa_jornada_idx;
    drop index if exists public.asistencia_pausa_unica_abierta;
    drop table if exists public.asistencia_pausas;
  else
    raise notice 'Tabla public.asistencia_pausas preservada. Para borrarla, ejecuta: set fastlook.confirmar_borrado_pausas = ''BORRAR_PAUSAS''; y vuelve a ejecutar este archivo.';
  end if;
end $$;

commit;
