import type { SupabaseClient } from '@supabase/supabase-js'

// Lo que devuelve public.buscar_catalogo_venta (fastlook_buscador_universal.sql): nunca costos ni ofertas.
export interface ArticuloCatalogoVenta {
  id: string
  proveedor_clave: 'REMO' | 'CEDIS' | 'AQUILA'
  proveedor_nombre: string
  codigo_original: string
  codigo_barras: string | null
  nombre: string
  descripcion: string
  categoria: string
  marca: string
  compatibilidades: string[]
  imagen_url: string | null
  imagen_thumbnail_url: string | null
  ambiguo: boolean
  inventario_producto_id: string | null
  inventario_precio: number | null
  precio_venta: number | null
  coincidencia: 'EXACTA' | 'PREFIJO' | 'PARCIAL' | 'APROXIMADA'
}
export interface PaginaCatalogoVenta { productos: ArticuloCatalogoVenta[]; hay_mas: boolean }

export const POR_PAGINA_CATALOGO_VENTA = 12

export async function buscarCatalogoVenta(cliente: SupabaseClient, { texto = '', codigos = null, limite = POR_PAGINA_CATALOGO_VENTA, offset = 0 }: { texto?: string; codigos?: string[] | null; limite?: number; offset?: number }): Promise<PaginaCatalogoVenta> {
  const { data, error } = await cliente.rpc('buscar_catalogo_venta', { p_busqueda: texto, p_codigos: codigos, p_limite: limite, p_offset: offset })
  if (error) throw new Error(error.code === 'PGRST202' ? 'El buscador de proveedores aún no está instalado (falta fastlook_buscador_universal.sql).' : 'No fue posible consultar el catálogo de proveedores.')
  return { productos: (data as PaginaCatalogoVenta | null)?.productos ?? [], hay_mas: Boolean((data as PaginaCatalogoVenta | null)?.hay_mas) }
}

// Un artículo de proveedor vinculado a un producto que ya aparece en los resultados del inventario sería el mismo artículo dos veces.
export const quitarDuplicadosInventario = <T extends Pick<ArticuloCatalogoVenta, 'inventario_producto_id'>>(articulos: readonly T[], idsInventario: ReadonlySet<string>) =>
  articulos.filter((a) => !a.inventario_producto_id || !idsInventario.has(a.inventario_producto_id))

// Lo que se cobra: el precio del inventario si está vinculado (se vende como producto FAST LOOK); si no, el del servidor.
export const precioArticuloCatalogo = (a: Pick<ArticuloCatalogoVenta, 'inventario_precio' | 'precio_venta'>) => a.inventario_precio ?? a.precio_venta ?? null
