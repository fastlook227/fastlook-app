-- SOLO LECTURA. Revisión previa a fastlook_fase4_pausas_checkin.sql.
-- Entrega en el mismo script: (a) jornadas abiertas como tabla tabular,
-- (b) pausas abiertas como NOTICEs (panel Messages de Supabase) emitidas
-- solo si la tabla ya existe. Todas las referencias a public.asistencia_pausas
-- están dentro de un EXECUTE dinámico protegido por to_regclass, así que en
-- primera instalación PostgreSQL nunca intenta resolver esa tabla.
-- No modifica datos, no modifica catálogo (ningún CREATE/ALTER/DROP/INSERT/UPDATE/DELETE/GRANT/REVOKE).

-- (a) Jornadas abiertas (sin salida), con bandera de jornada anterior MX.
select
  'jornada_abierta'                                                               as tipo,
  a.id                                                                            as id,
  u.nombre                                                                        as empleado,
  u.rol                                                                           as rol,
  a.fecha::text                                                                   as fecha,
  a.entrada                                                                       as inicio,
  ((a.entrada at time zone 'America/Mexico_City')::date <
   (statement_timestamp() at time zone 'America/Mexico_City')::date)              as es_anterior
from public.asistencias a
join public.usuarios   u on u.id = a.usuario_id
where a.salida is null
order by a.entrada;

-- (b) Pausas abiertas: sólo si la tabla ya existe (reinstalación).
--     En primera instalación emite un único NOTICE informativo y termina.
do $$
declare
  r         record;
  v_pausas  int := 0;
  v_sql     text;
begin
  if to_regclass('public.asistencia_pausas') is null then
    raise notice 'public.asistencia_pausas no existe aún (primera instalación): 0 pausas abiertas.';
    return;
  end if;

  v_sql :=
    $q$select p.id,
             u.nombre                                                       as empleado,
             u.rol                                                          as rol,
             a.fecha::text                                                  as fecha,
             p.inicio                                                       as inicio,
             p.motivo                                                       as motivo,
             ((p.inicio at time zone 'America/Mexico_City')::date <
              (statement_timestamp() at time zone 'America/Mexico_City')::date) as es_anterior
        from public.asistencia_pausas p
        join public.asistencias       a on a.id = p.asistencia_id
        join public.usuarios          u on u.id = a.usuario_id
       where p.fin is null
       order by p.inicio$q$;

  for r in execute v_sql loop
    v_pausas := v_pausas + 1;
    raise notice
      'pausa_abierta id=% empleado=% (%) asistencia_fecha=% inicio=% motivo=% es_anterior=%',
      r.id, r.empleado, r.rol, r.fecha, r.inicio,
      coalesce(r.motivo, '<sin motivo>'), r.es_anterior;
  end loop;

  raise notice 'Total pausas abiertas: %', v_pausas;
end $$;
