-- SOLO LECTURA de datos persistentes. Antes de fastlook_fase4_pausas_checkin.sql.
-- Devuelve 6 filas (las mismas verificaciones originales, mismo significado). Las filas
-- con ok=false detienen la instalación.
--
-- Nota técnica: la verificación de pausas huérfanas necesita leer public.asistencia_pausas
-- SOLO si esa tabla ya existe (reinstalación). PostgreSQL resuelve las referencias a tablas
-- en la etapa de parsing incluso dentro de ramas no alcanzadas por OR/CASE/LEFT JOIN, por
-- lo que en primera instalación una referencia estática fallaría con 42P01. La solución
-- idiomática es ejecutarla vía EXECUTE dinámico dentro de PL/pgSQL (lazy parsing) y
-- devolver los resultados mediante una tabla temporal local a la sesión. La temp table
-- se destruye automáticamente al COMMIT (ON COMMIT DROP); no modifica datos ni el
-- esquema persistente.

begin;

create temporary table _preflight_fase4_pausas (
  pos int primary key, control text, ok boolean, detalle text
) on commit drop;

do $$
declare
  v_deps_ok      boolean;
  v_huerfanas_ok boolean := true;  -- vacuamente true si la tabla no existe aún
  v_conflictos   text;
begin
  -- (1) Dependencias de las 5 fases previas instaladas (todas las funciones y tablas).
  v_deps_ok := (
    to_regprocedure('public.es_kikeadmin_nomina()')                               is not null
    and to_regprocedure('public.exigir_admin_checkin()')                          is not null
    and to_regprocedure('public.registrar_entrada_empleado(uuid)')                is not null
    and to_regprocedure('public.registrar_salida_empleado(uuid)')                 is not null
    and to_regprocedure('public.cerrar_jornada_abierta_admin(uuid,timestamptz,text)') is not null
    and to_regprocedure('public.obtener_nomina_checkin(date,date)')               is not null
    and to_regclass('public.asistencias')                                         is not null
    and to_regclass('public.asistencias_correcciones')                            is not null
    and to_regclass('public.configuracion_kikeadmin')                             is not null
    and to_regclass('public.configuracion_comisiones')                            is not null
  );

  -- (2) Ninguna pausa huérfana: EXECUTE dinámico protegido por to_regclass.
  --     En primera instalación no se compila la referencia a asistencia_pausas.
  if to_regclass('public.asistencia_pausas') is not null then
    execute $q$
      select not exists (
        select 1 from public.asistencia_pausas p
        left join public.asistencias a on a.id = p.asistencia_id
        where a.id is null
      )
    $q$ into v_huerfanas_ok;
  end if;

  -- (3) Firmas conflictivas de los 2 RPCs nuevos (si ya existen con otra firma).
  select string_agg(pr.proname || '(' || pg_get_function_identity_arguments(pr.oid) || ')', ', ')
    into v_conflictos
    from pg_proc pr
    join pg_namespace n on n.oid = pr.pronamespace
    where n.nspname = 'public'
      and pr.proname in ('iniciar_pausa_empleado', 'terminar_pausa_empleado')
      and pg_get_function_identity_arguments(pr.oid) not in ('p_usuario_id uuid, p_motivo text', 'p_usuario_id uuid');

  -- Conteos informativos protegidos: si falta la tabla base, devuelven 'N/A' sin romper la query.
  declare
    v_empleados text := 'N/A';
    v_jornadas  text := 'N/A';
  begin
    if to_regclass('public.usuarios') is not null then
      execute 'select count(*)::text from public.usuarios where activo = true and rol in (''Admin'', ''Vendedor'')' into v_empleados;
    end if;
    if to_regclass('public.asistencias') is not null then
      execute 'select count(*)::text from public.asistencias where salida is null' into v_jornadas;
    end if;

    insert into _preflight_fase4_pausas (pos, control, ok, detalle) values
      (1, 'fase 1-3 + fix + reorg instalados', v_deps_ok, null),
      (2, 'ninguna pausa huérfana apuntando a asistencia inexistente', v_huerfanas_ok,
          case when to_regclass('public.asistencia_pausas') is null then 'tabla aún no existe (primera instalación)' else null end),
      (3, 'sin funciones con el mismo nombre y otra firma', v_conflictos is null, v_conflictos),
      (4, '(informativo) ya instalada (reinstalación)', true,
          case when to_regprocedure('public.iniciar_pausa_empleado(uuid,text)') is null then 'no' else 'sí' end),
      (5, '(informativo) empleados activos', true, v_empleados),
      (6, '(informativo) jornadas abiertas sin salida', true, v_jornadas);
  end;
end $$;

select control, ok, detalle from _preflight_fase4_pausas order by pos;

commit;
