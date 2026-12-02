-- FAST LOOK · buscador universal de Generar venta: artículos del catálogo de proveedores por nombre, clave original,
-- código de barras, marca, categoría, descripción y compatibilidad, con las coincidencias exactas primero.
-- Ejecución manual; atómica; repetible. Requiere fastlook_venta_flexible_proveedores.sql y fastlook_catalogo_piloto_seguro.sql.
-- SÓLO LECTURA de datos: no cambia tablas, productos, ofertas, precios, costos, ventas ni inventario.
-- No reemplaza obtener_catalogo_proveedores (la sección independiente de proveedores queda igual).
-- Nunca devuelve costos ni ofertas: sólo el precio de venta que ya cobra el servidor (precio aprobado u oferta vigente × 1.30).
-- Verificación: consultas/verificacion_buscador_universal.sql · Reversión: fastlook_buscador_universal_rollback.sql
begin;

-- Clave comparable: mayúsculas y sólo letras/dígitos ("dfs - 108" = "DFS108"). Los valores originales no se tocan.
create or replace function public._clave_busqueda_catalogo(p_valor text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select upper(regexp_replace(coalesce(p_valor, ''), '[^[:alnum:]]', '', 'g'))
$$;

-- p_codigos (claves leídas por el escáner): EXACTA si la clave comparable coincide con la clave original o el código de
--   barras; APROXIMADA si sólo coincide confundiendo O/0 e I/L/1 (se muestra como sugerencia). p_busqueda se ignora.
-- p_busqueda (texto): EXACTA > PREFIJO de la clave > PARCIAL (cada palabra aparece en nombre, clave, barras, marca,
--   categoría, descripción o compatibilidad). Paginada: máximo 50 por página; hay_mas indica si existe otra página.
create or replace function public.buscar_catalogo_venta(p_busqueda text default '', p_codigos text[] default null, p_limite integer default 24, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_texto text := btrim(coalesce(p_busqueda, ''));
  v_clave text := public._clave_busqueda_catalogo(p_busqueda);
  v_limite integer := greatest(1, least(coalesce(p_limite, 24), 50));
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_claves text[]; v_canonicas text[]; v_palabras text[]; v_productos jsonb; v_total integer;
begin
  if not exists (select 1 from public.usuarios u where u.id = auth.uid() and u.activo = true and u.rol in ('Admin', 'Vendedor')) then
    raise exception using errcode = '42501', message = 'ROL_NO_PERMITIDO: Perfil no autorizado.';
  end if;
  select coalesce(array_agg(distinct k), '{}') into v_claves
  from (select public._clave_busqueda_catalogo(c) k from unnest(coalesce(p_codigos, '{}'::text[])) c) x where length(k) >= 3;
  v_claves := v_claves[1:20];
  select coalesce(array_agg(distinct translate(k, 'OIL', '011')), '{}') into v_canonicas from unnest(v_claves) k;
  -- Palabras escapadas para ILIKE (% y _ son literales).
  select coalesce(array_agg('%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%'), '{}') into v_palabras
  from unnest(regexp_split_to_array(v_texto, '\s+')) w where length(w) > 0;
  if cardinality(v_claves) = 0 and (length(v_texto) < 2 or cardinality(v_palabras) = 0) then
    return jsonb_build_object('productos', '[]'::jsonb, 'hay_mas', false);
  end if;

  with base as (
    select cp.id, cp.codigo_original, cp.codigo_barras, cp.nombre, cp.descripcion, cp.categoria, cp.marca, cp.compatibilidades,
           cp.imagen_url, cp.imagen_thumbnail_url, cp.ambiguo, cp.precio_venta_override, pr.clave as proveedor_clave, pr.nombre as proveedor_nombre,
           public._clave_busqueda_catalogo(cp.codigo_original) as k_codigo, public._clave_busqueda_catalogo(cp.codigo_barras) as k_barras
    from public.catalogo_productos cp join public.catalogo_proveedores pr on pr.id = cp.proveedor_id
    where cp.activo = true and pr.activo = true
  ), puntuados as (
    select b.*, case
      when cardinality(v_claves) > 0 then case
        when b.k_codigo = any(v_claves) or (b.k_barras <> '' and b.k_barras = any(v_claves)) then 0
        when translate(b.k_codigo, 'OIL', '011') = any(v_canonicas) or (b.k_barras <> '' and translate(b.k_barras, 'OIL', '011') = any(v_canonicas)) then 3 end
      when v_clave <> '' and (b.k_codigo = v_clave or (b.k_barras <> '' and b.k_barras = v_clave)) then 0
      when length(v_clave) >= 2 and b.k_codigo like v_clave || '%' then 1
      when not exists (select 1 from unnest(v_palabras) p where concat_ws(' ', b.nombre, b.codigo_original, b.codigo_barras, b.marca, b.categoria,
             b.descripcion, array_to_string(b.compatibilidades, ' ')) not ilike p) then 2
    end as rango
    from base b
  ), pagina as (
    select * from puntuados where rango is not null order by rango, nombre, id limit v_limite + 1 offset v_offset
  )
  select count(*), coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'proveedor_clave', p.proveedor_clave, 'proveedor_nombre', p.proveedor_nombre,
      'codigo_original', p.codigo_original, 'codigo_barras', p.codigo_barras, 'nombre', p.nombre, 'descripcion', p.descripcion, 'categoria', p.categoria,
      'marca', p.marca, 'compatibilidades', p.compatibilidades, 'imagen_url', p.imagen_url, 'imagen_thumbnail_url', p.imagen_thumbnail_url,
      'ambiguo', p.ambiguo, 'inventario_producto_id', v.producto_id, 'inventario_precio', i.precio,
      'precio_venta', coalesce(p.precio_venta_override, o.precio_sugerido),
      'coincidencia', (array['EXACTA', 'PREFIJO', 'PARCIAL', 'APROXIMADA'])[p.rango + 1])
      order by p.rango, p.nombre, p.id) filter (where p.n <= v_limite), '[]'::jsonb)
  into v_total, v_productos
  from (select pagina.*, row_number() over (order by rango, nombre, id) as n from pagina) p
  left join public.catalogo_vinculos_inventario v on v.catalogo_producto_id = p.id
  left join public.productos i on i.id = v.producto_id
  left join lateral public._oferta_vigente_catalogo(p.id) o on p.n <= v_limite;
  return jsonb_build_object('productos', v_productos, 'hay_mas', v_total > v_limite);
end $$;

revoke all on function public._clave_busqueda_catalogo(text) from public, anon, authenticated;
revoke all on function public.buscar_catalogo_venta(text, text[], integer, integer) from public, anon;
grant execute on function public.buscar_catalogo_venta(text, text[], integer, integer) to authenticated;

commit;
