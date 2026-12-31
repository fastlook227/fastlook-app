-- FAST LOOK AI V5.2 · rollback del presupuesto persistente (fastlook_ai_v52_consumo.sql).
begin;

drop function if exists public.estado_ai_v52(numeric);
drop function if exists public.liberar_ai_v52(uuid);
drop function if exists public.confirmar_ai_v52(uuid, numeric);
drop function if exists public.reservar_ai_v52(text, numeric, text, numeric);

drop policy if exists ai_v52_consumo_lectura_propia on public.ai_v52_consumo;
drop index if exists public.ai_v52_consumo_usuario_idx;
drop index if exists public.ai_v52_consumo_pool_estado_idx;
drop index if exists public.ai_v52_consumo_mes_idx;
drop table if exists public.ai_v52_consumo;

commit;
