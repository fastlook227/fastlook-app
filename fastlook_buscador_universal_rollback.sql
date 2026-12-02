-- FAST LOOK · reversión de fastlook_buscador_universal.sql. Atómica; repetible. Sólo retira las dos funciones de búsqueda:
-- no hay datos que restaurar. Antes, publica el frontend sin el buscador universal (o acepta que la sección de proveedores
-- dentro de Generar venta muestre "no disponible"; la venta de inventario y el catálogo independiente siguen funcionando).
begin;
drop function if exists public.buscar_catalogo_venta(text, text[], integer, integer);
drop function if exists public._clave_busqueda_catalogo(text);
commit;
