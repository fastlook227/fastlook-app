-- FAST LOOK AI V5.2 · presupuesto persistente separado del pool de Vision.
-- Pool mensual con patrón reservar → confirmar/liberar para evitar carreras entre llamadas.
-- Ejecución MANUAL por el dueño. Reversión: fastlook_ai_v52_consumo_rollback.sql.
--
-- "pool" distingue subsistemas (ej. 'embeddings_texto', 'chat', 'cse') por si el admin
-- quiere tope separado por área. El límite TOTAL del mes se aplica agregado.
--
-- Estados:
--   reservado  → se separó presupuesto, operación en curso
--   confirmado → operación exitosa, se contabiliza el usd_real
--   liberado   → operación falló o se canceló, no cuenta

begin;

create table if not exists public.ai_v52_consumo (
  id uuid primary key default gen_random_uuid(),
  pool text not null check (length(pool) between 1 and 40),
  estado text not null check (estado in ('reservado','confirmado','liberado')),
  usd numeric(10, 6) not null check (usd >= 0),
  modelo text not null check (length(modelo) between 1 and 80),
  usuario_id uuid not null references auth.users(id) on delete cascade,
  creado_at timestamptz not null default now(),
  actualizado_at timestamptz not null default now()
);

create index if not exists ai_v52_consumo_mes_idx on public.ai_v52_consumo (creado_at desc);
create index if not exists ai_v52_consumo_pool_estado_idx on public.ai_v52_consumo (pool, estado);
create index if not exists ai_v52_consumo_usuario_idx on public.ai_v52_consumo (usuario_id, creado_at desc);

alter table public.ai_v52_consumo enable row level security;

revoke all on table public.ai_v52_consumo from public, anon, authenticated;
grant select on public.ai_v52_consumo to authenticated;

drop policy if exists ai_v52_consumo_lectura_propia on public.ai_v52_consumo;
create policy ai_v52_consumo_lectura_propia on public.ai_v52_consumo
  for select to authenticated using (usuario_id = auth.uid());

-- Reserva: valida que (gasto_confirmado + reservado_pendiente + usd) <= tope del mes.
-- "mes" = date_trunc('month', now()). El rollover natural libera presupuesto cada primer día.
create or replace function public.reservar_ai_v52(
  p_pool text, p_usd numeric, p_modelo text, p_tope_mensual_usd numeric
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_gasto_mes numeric;
  v_id uuid;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  if p_pool is null or length(btrim(p_pool)) = 0 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: pool obligatorio.'; end if;
  if p_usd is null or p_usd < 0 or p_usd > 10 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: usd fuera de rango (0..10).'; end if;
  if p_tope_mensual_usd is null or p_tope_mensual_usd <= 0 or p_tope_mensual_usd > 1000 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: tope_mensual fuera de rango.'; end if;
  if p_modelo is null or length(btrim(p_modelo)) = 0 or length(p_modelo) > 80 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: modelo obligatorio.'; end if;

  lock table public.ai_v52_consumo in share row exclusive mode;

  select coalesce(sum(usd), 0) into v_gasto_mes
    from public.ai_v52_consumo
    where estado in ('reservado','confirmado')
      and creado_at >= date_trunc('month', now());

  if v_gasto_mes + p_usd > p_tope_mensual_usd then
    return jsonb_build_object(
      'ok', false, 'motivo', 'tope',
      'gasto_mes_usd', v_gasto_mes, 'tope_mensual_usd', p_tope_mensual_usd
    );
  end if;

  insert into public.ai_v52_consumo (pool, estado, usd, modelo, usuario_id)
    values (btrim(p_pool), 'reservado', p_usd, btrim(p_modelo), v_actor)
    returning id into v_id;

  return jsonb_build_object(
    'ok', true, 'reserva_id', v_id,
    'gasto_mes_usd', v_gasto_mes + p_usd, 'tope_mensual_usd', p_tope_mensual_usd
  );
end $$;

revoke all on function public.reservar_ai_v52(text, numeric, text, numeric) from public, anon, authenticated;
grant execute on function public.reservar_ai_v52(text, numeric, text, numeric) to service_role;

-- Confirma: marca la reserva como consumo real. p_usd_real puede diferir del estimado.
create or replace function public.confirmar_ai_v52(
  p_reserva_id uuid, p_usd_real numeric
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_reserva_id is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: reserva_id obligatorio.'; end if;
  if p_usd_real is null or p_usd_real < 0 or p_usd_real > 10 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: usd_real fuera de rango.'; end if;

  update public.ai_v52_consumo
    set estado = 'confirmado', usd = p_usd_real, actualizado_at = now()
    where id = p_reserva_id and estado = 'reservado';

  if not found then return jsonb_build_object('ok', false, 'motivo', 'no_encontrada'); end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.confirmar_ai_v52(uuid, numeric) from public, anon, authenticated;
grant execute on function public.confirmar_ai_v52(uuid, numeric) to service_role;

-- Libera: marca la reserva como no utilizada (falló la operación).
create or replace function public.liberar_ai_v52(p_reserva_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_reserva_id is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: reserva_id obligatorio.'; end if;

  update public.ai_v52_consumo
    set estado = 'liberado', usd = 0, actualizado_at = now()
    where id = p_reserva_id and estado = 'reservado';

  if not found then return jsonb_build_object('ok', false, 'motivo', 'no_encontrada'); end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.liberar_ai_v52(uuid) from public, anon, authenticated;
grant execute on function public.liberar_ai_v52(uuid) to service_role;

-- Estado agregado del mes actual. Authenticated puede leer para que la UI muestre consumo.
create or replace function public.estado_ai_v52(p_tope_mensual_usd numeric)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_confirmado numeric;
  v_reservado numeric;
  v_por_pool jsonb;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;

  select coalesce(sum(usd), 0) into v_confirmado
    from public.ai_v52_consumo
    where estado = 'confirmado' and creado_at >= date_trunc('month', now());

  select coalesce(sum(usd), 0) into v_reservado
    from public.ai_v52_consumo
    where estado = 'reservado' and creado_at >= date_trunc('month', now());

  select coalesce(jsonb_object_agg(pool, usd_sum), '{}'::jsonb) into v_por_pool from (
    select pool, sum(usd) as usd_sum
      from public.ai_v52_consumo
      where estado in ('reservado','confirmado')
        and creado_at >= date_trunc('month', now())
      group by pool
  ) t;

  return jsonb_build_object(
    'tope_mensual_usd', p_tope_mensual_usd,
    'gasto_confirmado_usd', v_confirmado,
    'reservado_pendiente_usd', v_reservado,
    'disponible_usd', greatest(p_tope_mensual_usd - (v_confirmado + v_reservado), 0),
    'por_pool', v_por_pool,
    'mes_inicio', date_trunc('month', now())
  );
end $$;

revoke all on function public.estado_ai_v52(numeric) from public, anon;
grant execute on function public.estado_ai_v52(numeric) to authenticated, service_role;

commit;
