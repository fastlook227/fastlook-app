-- SOLO LECTURA de datos persistentes. Después de fastlook_fase4_pausas_checkin.sql:
-- todas las filas deben salir ok = true. Devuelve 10 filas con los mismos controles y
-- su significado original. La fila 10 (invariante sobre datos) se evalúa vía EXECUTE
-- dinámico protegido por to_regclass para que si alguien corre esta verificación antes
-- de instalar, devuelva ok=false con detalle legible en vez del error 42P01.
-- La temp table se destruye al COMMIT (ON COMMIT DROP): no modifica datos ni esquema.

begin;

create temporary table _verif_fase4_pausas (
  pos int primary key, control text, ok boolean
) on commit drop;

do $$
declare
  v_tabla_existe   boolean := to_regclass('public.asistencia_pausas') is not null;
  v_invariante_ok  boolean := false;
begin
  if v_tabla_existe then
    execute $q$
      select not exists (
        select 1 from public.asistencia_pausas
        where fin is null
        group by asistencia_id having count(*) > 1
      )
    $q$ into v_invariante_ok;
  end if;

  insert into _verif_fase4_pausas (pos, control, ok) values
    (1, 'tabla asistencia_pausas existe con RLS activa',
      exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relname = 'asistencia_pausas' and c.relrowsecurity)),
    (2, 'tabla sin acceso directo para anon/authenticated',
      v_tabla_existe and not exists (select 1 from unnest(array['anon','authenticated']) r,
        unnest(array['SELECT','INSERT','UPDATE','DELETE']) p where has_table_privilege(r, 'public.asistencia_pausas', p))),
    (3, 'índice parcial único de pausa abierta existe',
      exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'asistencia_pausas'
              and indexname = 'asistencia_pausa_unica_abierta' and indexdef ilike '%where (fin is null)%')),
    (4, 'los 2 RPC nuevos son SECURITY DEFINER con search_path vacío',
      (select count(*) = 2 and bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('iniciar_pausa_empleado','terminar_pausa_empleado'))),
    (5, 'authenticated ejecuta los 2 RPC nuevos; anon no',
      to_regprocedure('public.iniciar_pausa_empleado(uuid,text)') is not null
      and to_regprocedure('public.terminar_pausa_empleado(uuid)') is not null
      and has_function_privilege('authenticated', 'public.iniciar_pausa_empleado(uuid,text)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.terminar_pausa_empleado(uuid)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.iniciar_pausa_empleado(uuid,text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.terminar_pausa_empleado(uuid)', 'EXECUTE')),
    (6, 'salida manual y cierre administrativo cierran pausas (referencian asistencia_pausas)',
      (select coalesce(p.prosrc ilike '%asistencia_pausas%' and p.prosrc ilike '%cerrada_por_salida%', false)
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'registrar_salida_empleado')
      and (select coalesce(p.prosrc ilike '%asistencia_pausas%' and p.prosrc ilike '%cerrada_por_salida%', false)
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'cerrar_jornada_abierta_admin')),
    (7, 'obtener_nomina_checkin incluye pausas en el JSON',
      (select coalesce(p.prosrc ilike '%asistencia_pausas%' and p.prosrc ilike '%pausas_minutos%', false)
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'obtener_nomina_checkin')),
    (8, 'lock unificado hashtextextended(''checkin:''||usuario_id) en las 5 operaciones',
      (select count(*) = 5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
       and p.proname in ('registrar_entrada_empleado','registrar_salida_empleado','iniciar_pausa_empleado','terminar_pausa_empleado','cerrar_jornada_abierta_admin')
       and p.prosrc ilike '%hashtextextended(''checkin:%')),
    (9, 'propietario coherente con RPCs de checkin existentes',
      (select count(distinct p.proowner) = 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
       and p.proname in ('iniciar_pausa_empleado','terminar_pausa_empleado','registrar_entrada_empleado','registrar_salida_empleado','es_kikeadmin_nomina'))),
    (10, 'invariante: sólo una pausa abierta por asistencia', v_invariante_ok);
end $$;

select control, ok from _verif_fase4_pausas order by pos;

commit;
