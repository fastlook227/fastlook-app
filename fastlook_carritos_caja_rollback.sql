-- FAST LOOK · reversión de fastlook_carritos_caja.sql. Atómica; repetible. Antes, publica el frontend sin «Enviar a caja
-- principal». Borra los carritos transferidos (sólo propuestas: nunca fueron ventas ni movieron inventario).
begin;
drop function if exists public.cerrar_carrito_caja(uuid, text, text);
drop function if exists public.tomar_carrito_caja(uuid);
drop function if exists public.carritos_caja_bandeja();
drop function if exists public.enviar_carrito_caja(uuid, text, jsonb);
drop function if exists public._validar_lineas_carrito_caja(jsonb);
drop function if exists public._usuario_caja_activo();
drop table if exists public.carritos_caja;
commit;
