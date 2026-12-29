-- FAST LOOK Vision · Fase 2 · presupuesto y rate-limit persistentes para /api/vision/identificar.
-- Ejecución manual. No modifica ninguna tabla existente. Reversión: fastlook_vision_consumo_rollback.sql.
-- La función registrar_vision_consumo bloquea la tabla en SHARE ROW EXCLUSIVE para evitar carrera entre
-- solicitudes concurrentes y la invoca sólo service_role (desde lib/supabaseAdmin.ts). authenticated puede
-- leer su propio historial para que la UI muestre su consumo; anon no toca nada.
begin;

create table if not exists public.vision_consumo (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null references auth.users(id) on delete cascade,
  usd numeric(10, 6) not null check (usd > 0),
  modelo text not null check (length(modelo) between 1 and 80),
  creado_at timestamptz not null default now()
);

create index if not exists vision_consumo_usuario_creado_idx on public.vision_consumo (usuario_id, creado_at desc);
create index if not exists vision_consumo_creado_idx on public.vision_consumo (creado_at desc);

alter table public.vision_consumo enable row level security;

revoke all on table public.vision_consumo from public, anon, authenticated;
grant select on public.vision_consumo to authenticated;

drop policy if exists vision_consumo_lectura_propia on public.vision_consumo;
create policy vision_consumo_lectura_propia on public.vision_consumo
  for select to authenticated using (usuario_id = auth.uid());

-- Registrar y/o rechazar una llamada. Atómica: SELECT + INSERT bajo lock explícito.
-- Devuelve jsonb { ok, motivo?, gasto_usd, llamadas_hora, tope_usd, limite_hora }.
create or replace function public.registrar_vision_consumo(
  p_usuario_id uuid,
  p_usd numeric,
  p_modelo text,
  p_tope_usd numeric,
  p_limite_hora integer
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_gasto numeric;
  v_llamadas_hora integer;
begin
  if p_usuario_id is null then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: usuario_id obligatorio.'; end if;
  if p_usd is null or p_usd <= 0 or p_usd > 1 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: usd debe ser mayor que 0 y <= 1.'; end if;
  if p_tope_usd is null or p_tope_usd <= 0 or p_tope_usd > 1000 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: tope_usd fuera de rango.'; end if;
  if p_limite_hora is null or p_limite_hora <= 0 or p_limite_hora > 10000 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: limite_hora fuera de rango.'; end if;
  if p_modelo is null or length(btrim(p_modelo)) = 0 or length(p_modelo) > 80 then raise exception using errcode = '22023', message = 'CAMPO_INVALIDO: modelo obligatorio.'; end if;

  lock table public.vision_consumo in share row exclusive mode;

  select coalesce(sum(usd), 0) into v_gasto from public.vision_consumo;
  if v_gasto + p_usd > p_tope_usd then
    return jsonb_build_object(
      'ok', false, 'motivo', 'tope',
      'gasto_usd', v_gasto, 'tope_usd', p_tope_usd, 'limite_hora', p_limite_hora, 'llamadas_hora', 0
    );
  end if;

  select count(*) into v_llamadas_hora from public.vision_consumo
    where usuario_id = p_usuario_id and creado_at > now() - interval '1 hour';
  if v_llamadas_hora >= p_limite_hora then
    return jsonb_build_object(
      'ok', false, 'motivo', 'rate_limit',
      'gasto_usd', v_gasto, 'tope_usd', p_tope_usd, 'limite_hora', p_limite_hora, 'llamadas_hora', v_llamadas_hora
    );
  end if;

  insert into public.vision_consumo (usuario_id, usd, modelo) values (p_usuario_id, p_usd, btrim(p_modelo));
  return jsonb_build_object(
    'ok', true,
    'gasto_usd', v_gasto + p_usd, 'tope_usd', p_tope_usd,
    'limite_hora', p_limite_hora, 'llamadas_hora', v_llamadas_hora + 1
  );
end $$;

revoke all on function public.registrar_vision_consumo(uuid, numeric, text, numeric, integer) from public, anon, authenticated;
grant execute on function public.registrar_vision_consumo(uuid, numeric, text, numeric, integer) to service_role;

-- Resumen sin exponer el historial crudo; puede llamarse desde authenticated.
create or replace function public.estado_vision_consumo(p_tope_usd numeric, p_limite_hora integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_gasto numeric;
  v_llamadas_hora integer := 0;
begin
  if v_actor is null then raise exception using errcode = '42501', message = 'SIN_SESION: Se requiere una sesión autenticada.'; end if;
  select coalesce(sum(usd), 0) into v_gasto from public.vision_consumo;
  select count(*) into v_llamadas_hora from public.vision_consumo
    where usuario_id = v_actor and creado_at > now() - interval '1 hour';
  return jsonb_build_object(
    'gasto_usd', v_gasto, 'tope_usd', p_tope_usd,
    'limite_hora', p_limite_hora, 'llamadas_hora', v_llamadas_hora
  );
end $$;

revoke all on function public.estado_vision_consumo(numeric, integer) from public, anon;
grant execute on function public.estado_vision_consumo(numeric, integer) to authenticated, service_role;

commit;
