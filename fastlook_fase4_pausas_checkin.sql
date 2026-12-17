-- FAST LOOK Check In · Fase 4: pausas no remuneradas. Ejecución manual (Supabase SQL Editor), atómica y repetible.
-- Requiere: fase1_checkin + fase2_asistencias_comisiones + fase3_fotos_trabajos_mecanicos + fix_checkin_produccion + reorganizacion_checkin_nomina.
-- ANTES: consultas/preflight_pausas_checkin.sql. DESPUÉS: consultas/verificacion_pausas_checkin.sql.
-- Reversión: fastlook_fase4_pausas_checkin_rollback.sql.
--   · AGREGA: tabla asistencia_pausas + 2 RPCs (iniciar_pausa_empleado, terminar_pausa_empleado).
--   · REEMPLAZA in-place con lock unificado por jornada ('checkin:' || usuario_id):
--     registrar_entrada_empleado, registrar_salida_empleado, cerrar_jornada_abierta_admin, obtener_nomina_checkin.
--   · NO altera tablas existentes salvo la columna `salida` ya actualizada. No modifica productos, ventas,
--     comisiones, costos, existencias ni vínculos 3D.
--   · Regla de nómina: las pausas NO se remuneran. Se descuentan del total bruto antes del cap de 8 h
--     (sólo cuenta la duración acumulada, no cuándo ocurrió la pausa).
begin;

do $$
begin
  if to_regprocedure('public.es_kikeadmin_nomina()') is null or to_regprocedure('public.exigir_admin_checkin()') is null
     or to_regprocedure('public.registrar_entrada_empleado(uuid)') is null or to_regprocedure('public.registrar_salida_empleado(uuid)') is null
     or to_regprocedure('public.cerrar_jornada_abierta_admin(uuid,timestamptz,text)') is null
     or to_regprocedure('public.obtener_nomina_checkin(date,date)') is null
     or to_regclass('public.asistencias') is null or to_regclass('public.asistencias_correcciones') is null then
    raise exception 'DEPENDENCIA: instala primero fastlook_fase1_checkin.sql, fase2, fase3, fix_checkin_produccion y reorganizacion_checkin_nomina.';
  end if;
end $$;

-- Tabla de pausas no remuneradas (una pausa abierta por asistencia, varias cerradas, todas con duración preservada).
create table if not exists public.asistencia_pausas (
  id uuid primary key default gen_random_uuid(),
  asistencia_id uuid not null references public.asistencias(id) on delete restrict,
  inicio timestamptz not null default clock_timestamp(),
  fin timestamptz,
  motivo text check (char_length(btrim(coalesce(motivo, ''))) <= 200),
  cerrada_por_salida boolean not null default false,
  created_by uuid not null references public.usuarios(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint asistencia_pausa_fin_posterior check (fin is null or fin >= inicio)
);
create unique index if not exists asistencia_pausa_unica_abierta on public.asistencia_pausas (asistencia_id) where fin is null;
create index if not exists asistencia_pausa_jornada_idx on public.asistencia_pausas (asistencia_id, inicio);
alter table public.asistencia_pausas enable row level security;
revoke all on public.asistencia_pausas from public, anon, authenticated;

-- Lock unificado: todas las operaciones sobre una jornada toman el mismo advisory lock
-- `hashtextextended('checkin:' || usuario_id, 0)`. Entrada, salida, pausa, reanudar y cierre administrativo
-- se serializan por empleado dentro de la transacción. No hay ventana para pausa + salida concurrentes.

create or replace function public.registrar_entrada_empleado(p_usuario_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_ahora timestamptz := clock_timestamp();
  v_fecha date := (v_ahora at time zone 'America/Mexico_City')::date; v_jornada public.asistencias%rowtype;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_usuario_id <> v_actor and not public.es_kikeadmin_nomina() then
    raise exception using errcode = '42501', message = 'ASISTENCIA_AJENA: Sólo puedes registrar tu propia entrada.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('checkin:' || p_usuario_id::text, 0));
  if not exists (select 1 from public.usuarios where id = p_usuario_id and activo = true and rol in ('Admin', 'Vendedor')) then
    raise exception using errcode = 'P0002', message = 'El empleado no existe o está inactivo.';
  end if;
  select * into v_jornada from public.asistencias where usuario_id = p_usuario_id and salida is null order by entrada desc limit 1 for update;
  if found then
    if v_jornada.fecha = v_fecha then
      return jsonb_build_object('ok', true, 'idempotente', true, 'id', v_jornada.id, 'accion', 'entrada', 'timestamp', v_jornada.entrada);
    end if;
    raise exception using errcode = 'P0001', message = 'JORNADA_ABIERTA_EXISTENTE: Existe una jornada anterior abierta.';
  end if;
  select * into v_jornada from public.asistencias where usuario_id = p_usuario_id and fecha = v_fecha limit 1 for update;
  if found then
    return jsonb_build_object('ok', true, 'idempotente', true, 'id', v_jornada.id, 'accion', 'entrada', 'timestamp', v_jornada.entrada);
  end if;
  insert into public.asistencias (usuario_id, fecha, entrada, tarifa_normal, tarifa_extra, limite_horas_normales, created_by)
  values (p_usuario_id, v_fecha, v_ahora, 35, 45, 8, v_actor) returning * into v_jornada;
  return jsonb_build_object('ok', true, 'idempotente', false, 'id', v_jornada.id, 'accion', 'entrada', 'timestamp', v_jornada.entrada);
end;
$$;

-- Salida manual: si existe pausa abierta se cierra a la hora de salida con cerrada_por_salida=true.
create or replace function public.registrar_salida_empleado(p_usuario_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_ahora timestamptz := clock_timestamp();
  v_jornada public.asistencias%rowtype; v_pausas_cerradas int;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_usuario_id <> v_actor and not public.es_kikeadmin_nomina() then
    raise exception using errcode = '42501', message = 'ASISTENCIA_AJENA: Sólo puedes registrar tu propia salida.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('checkin:' || p_usuario_id::text, 0));
  select * into v_jornada from public.asistencias where usuario_id = p_usuario_id and salida is null order by entrada desc limit 1 for update;
  if not found then raise exception using errcode = 'P0002', message = 'No existe una jornada abierta para cerrar.'; end if;
  if (v_jornada.entrada at time zone 'America/Mexico_City')::date < (v_ahora at time zone 'America/Mexico_City')::date then
    raise exception using errcode = 'P0001', message = 'JORNADA_ANTERIOR_REQUIERE_REVISION: Solicita a KIKEADMIN la corrección.';
  end if;
  with cerradas as (
    update public.asistencia_pausas
      set fin = v_ahora, cerrada_por_salida = true, updated_at = v_ahora
      where asistencia_id = v_jornada.id and fin is null
      returning id
  )
  select count(*)::int into v_pausas_cerradas from cerradas;
  update public.asistencias set salida = v_ahora, updated_at = v_ahora where id = v_jornada.id;
  return jsonb_build_object('ok', true, 'id', v_jornada.id, 'accion', 'salida', 'timestamp', v_ahora,
    'pausas_cerradas_por_salida', v_pausas_cerradas);
end;
$$;

-- Cierre administrativo (KIKEADMIN): también cierra pausas abiertas a la hora de salida, preservando su duración.
create or replace function public.cerrar_jornada_abierta_admin(p_asistencia_id uuid, p_salida timestamptz, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid; v_usuario uuid; v_jornada public.asistencias%rowtype; v_pausas_cerradas int;
begin
  v_actor := public.exigir_admin_checkin();
  if p_salida is null or length(btrim(coalesce(p_motivo, ''))) = 0 then
    raise exception using errcode = '22023', message = 'La salida y el motivo son obligatorios.';
  end if;
  -- usuario_id es inmutable en asistencias; tomarlo antes del lock es seguro.
  select usuario_id into v_usuario from public.asistencias where id = p_asistencia_id;
  if v_usuario is null then raise exception using errcode = 'P0002', message = 'La jornada no existe.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('checkin:' || v_usuario::text, 0));
  select * into v_jornada from public.asistencias where id = p_asistencia_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'La jornada no existe.'; end if;
  if v_jornada.salida is not null then raise exception using errcode = '23505', message = 'La jornada ya fue cerrada.'; end if;
  if p_salida < v_jornada.entrada then raise exception using errcode = '22007', message = 'La salida no puede ser anterior a la entrada.'; end if;
  if p_salida > clock_timestamp() then raise exception using errcode = '22007', message = 'La salida no puede estar en el futuro.'; end if;
  insert into public.asistencias_correcciones (asistencia_id, salida_anterior, salida_nueva, motivo, corregido_por)
  values (v_jornada.id, v_jornada.salida, p_salida, btrim(p_motivo), v_actor);
  with cerradas as (
    update public.asistencia_pausas
      set fin = p_salida, cerrada_por_salida = true, updated_at = clock_timestamp()
      where asistencia_id = v_jornada.id and fin is null
      returning id
  )
  select count(*)::int into v_pausas_cerradas from cerradas;
  update public.asistencias set salida = p_salida, updated_at = clock_timestamp() where id = v_jornada.id;
  return jsonb_build_object('ok', true, 'id', v_jornada.id, 'salida', p_salida,
    'pausas_cerradas_por_salida', v_pausas_cerradas);
end;
$$;

-- Nómina enriquecida con pausas por jornada.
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
  if p_desde is null or p_hasta is null or p_desde > p_hasta then
    raise exception using errcode = '22023', message = 'PERIODO_INVALIDO: El periodo no es válido.';
  end if;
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
      'es_anterior', (actual.salida is null and actual.fecha < v_hoy),
      'pausas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'inicio', p.inicio, 'fin', p.fin, 'motivo', p.motivo, 'cerrada_por_salida', p.cerrada_por_salida
      ) order by p.inicio) from public.asistencia_pausas p where p.asistencia_id = actual.id), '[]'::jsonb),
      'pausas_minutos', coalesce((select sum(extract(epoch from (coalesce(p.fin, statement_timestamp()) - p.inicio)) / 60)::int
        from public.asistencia_pausas p where p.asistencia_id = actual.id), 0)
    ) end,
    'jornadas', coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'fecha', a.fecha, 'entrada', a.entrada, 'salida', a.salida,
      'tarifa_normal', a.tarifa_normal, 'tarifa_extra', a.tarifa_extra,
      'limite_horas_normales', a.limite_horas_normales,
      'es_anterior', (a.salida is null and a.fecha < v_hoy),
      'pausas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'inicio', p.inicio, 'fin', p.fin, 'motivo', p.motivo, 'cerrada_por_salida', p.cerrada_por_salida
      ) order by p.inicio) from public.asistencia_pausas p where p.asistencia_id = a.id), '[]'::jsonb),
      'pausas_minutos', coalesce((select sum(extract(epoch from (coalesce(p.fin, statement_timestamp()) - p.inicio)) / 60)::int
        from public.asistencia_pausas p where p.asistencia_id = a.id), 0)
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

-- Iniciar pausa: una activa por jornada; rechaza duplicados con el índice parcial.
create or replace function public.iniciar_pausa_empleado(p_usuario_id uuid, p_motivo text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_ahora timestamptz := clock_timestamp();
  v_hoy date := (v_ahora at time zone 'America/Mexico_City')::date;
  v_jornada public.asistencias%rowtype; v_pausa public.asistencia_pausas%rowtype;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_usuario_id <> v_actor and not public.es_kikeadmin_nomina() then
    raise exception using errcode = '42501', message = 'SOLO_PROPIA_O_KIKEADMIN: Sólo puedes registrar tus propias pausas.';
  end if;
  if p_motivo is not null and char_length(btrim(p_motivo)) > 200 then
    raise exception using errcode = '22023', message = 'MOTIVO_INVALIDO: El motivo debe tener máximo 200 caracteres.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('checkin:' || p_usuario_id::text, 0));
  select * into v_jornada from public.asistencias where usuario_id = p_usuario_id and salida is null order by entrada desc limit 1 for update;
  if not found then raise exception using errcode = 'P0002', message = 'SIN_JORNADA_ABIERTA: No hay jornada abierta para pausar.'; end if;
  if v_jornada.fecha < v_hoy then
    raise exception using errcode = 'P0001', message = 'JORNADA_ANTERIOR_REQUIERE_REVISION: Solicita a KIKEADMIN la corrección antes de pausar.';
  end if;
  begin
    insert into public.asistencia_pausas (asistencia_id, inicio, motivo, created_by)
    values (v_jornada.id, v_ahora, nullif(btrim(coalesce(p_motivo, '')), ''), v_actor)
    returning * into v_pausa;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'PAUSA_YA_ACTIVA: Ya hay una pausa activa en esta jornada.';
  end;
  return jsonb_build_object('ok', true, 'id', v_pausa.id, 'asistencia_id', v_jornada.id,
    'inicio', v_pausa.inicio, 'motivo', v_pausa.motivo);
end;
$$;

-- Terminar pausa activa de la jornada en curso.
create or replace function public.terminar_pausa_empleado(p_usuario_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_actor uuid := auth.uid(); v_ahora timestamptz := clock_timestamp();
  v_jornada public.asistencias%rowtype; v_pausa public.asistencia_pausas%rowtype;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_usuario_id <> v_actor and not public.es_kikeadmin_nomina() then
    raise exception using errcode = '42501', message = 'SOLO_PROPIA_O_KIKEADMIN: Sólo puedes terminar tus propias pausas.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('checkin:' || p_usuario_id::text, 0));
  select * into v_jornada from public.asistencias where usuario_id = p_usuario_id and salida is null order by entrada desc limit 1 for update;
  if not found then raise exception using errcode = 'P0002', message = 'SIN_JORNADA_ABIERTA: No hay jornada abierta.'; end if;
  update public.asistencia_pausas set fin = v_ahora, updated_at = v_ahora
    where asistencia_id = v_jornada.id and fin is null
    returning * into v_pausa;
  if not found then raise exception using errcode = 'P0002', message = 'SIN_PAUSA_ACTIVA: No hay pausa activa que reanudar.'; end if;
  return jsonb_build_object('ok', true, 'id', v_pausa.id, 'asistencia_id', v_jornada.id,
    'inicio', v_pausa.inicio, 'fin', v_pausa.fin,
    'minutos', (extract(epoch from (v_pausa.fin - v_pausa.inicio)) / 60)::numeric(10,2));
end;
$$;

-- Permisos: los RPCs reemplazados conservan sus grants (create or replace no los toca).
-- Los nuevos se exponen solo a usuarios autenticados; la autorización final vive dentro del cuerpo.
revoke all on function public.iniciar_pausa_empleado(uuid, text) from public, anon, authenticated;
revoke all on function public.terminar_pausa_empleado(uuid) from public, anon, authenticated;
grant execute on function public.iniciar_pausa_empleado(uuid, text) to authenticated;
grant execute on function public.terminar_pausa_empleado(uuid) to authenticated;

commit;
