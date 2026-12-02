-- SOLO LECTURA. Exporta en UNA celda JSON los productos del inventario que podrían ser chicotes o balatas, con su costo
-- y precio actuales, para la simulación local de reglas (scripts/simular_reglas_precios.mjs --inventario <archivo>).
-- No cambia nada. Contiene costos: guarda el archivo fuera del repositorio y no lo compartas.
select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nombre', p.nombre, 'tipo', p.tipo, 'costo', p.costo, 'precio', p.precio,
  'precio_aprobado', exists (select 1 from public.historial_precios_productos h where h.producto_id = p.id)) order by p.nombre), '[]'::jsonb) as candidatos
from public.productos p
where not coalesce(p.archivado, false) and (p.nombre ilike '%chicote%' or p.tipo ilike '%chicote%' or p.nombre ilike '%balata%' or p.tipo ilike '%balata%');
