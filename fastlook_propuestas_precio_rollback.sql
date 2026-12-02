-- FAST LOOK · reversión de fastlook_propuestas_precio.sql. Atómica; repetible. Antes, publica el frontend sin el botón
-- «Proponer como precio oficial». Retira funciones y propuestas; NO revierte precios ya aprobados (su rastro queda en
-- historial_precios_productos / historial_precios_catalogo, como cualquier aprobación).
begin;
drop function if exists public.revisar_propuesta_precio(uuid, boolean, text);
drop function if exists public.listar_propuestas_precio();
drop function if exists public.proponer_precio_oficial(text, uuid, numeric, text);
drop function if exists public._precio_oficial_actual(text, uuid);
drop table if exists public.propuestas_precio_oficial;
commit;
