-- FAST LOOK Vision V5.2 · rollback del índice semántico de texto (fastlook_vision_indice_texto.sql).
-- No toca productos. Mantiene la extensión vector.
begin;

drop function if exists public.upsert_vision_indice_texto(uuid, text, vector, text, text, integer);
drop function if exists public.estado_indice_texto();
drop function if exists public.buscar_vecinos_texto(vector, integer);

drop policy if exists vision_indice_texto_lectura on public.vision_indice_texto_productos;
drop index if exists public.vision_indice_texto_indexado_idx;
drop index if exists public.vision_indice_texto_embedding_idx;
drop table if exists public.vision_indice_texto_productos;

commit;
