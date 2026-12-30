-- FAST LOOK Vision · rollback del índice visual (fastlook_vision_indice.sql).
-- No toca productos. Mantiene la extensión vector porque puede usarse por otras funciones.
begin;

drop function if exists public.upsert_vision_indice(uuid, text, vector, text, text, integer);
drop function if exists public.estado_indice_visual();
drop function if exists public.buscar_vecinos_visuales(vector, integer);

drop policy if exists vision_indice_lectura on public.vision_indice_productos;
drop index if exists public.vision_indice_productos_indexado_idx;
drop index if exists public.vision_indice_productos_embedding_idx;
drop table if exists public.vision_indice_productos;

-- La extensión vector NO se elimina: puede estar en uso en otras instalaciones del repo.
-- Para quitarla también: drop extension if exists vector;

commit;
