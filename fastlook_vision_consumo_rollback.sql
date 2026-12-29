-- Reversión de fastlook_vision_consumo.sql. No conserva historial de consumo.
begin;

drop function if exists public.registrar_vision_consumo(uuid, numeric, text, numeric, integer);
drop function if exists public.estado_vision_consumo(numeric, integer);
drop policy if exists vision_consumo_lectura_propia on public.vision_consumo;
drop table if exists public.vision_consumo;

commit;
