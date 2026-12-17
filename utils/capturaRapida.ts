import type { SupabaseClient } from '@supabase/supabase-js'
import type { Producto } from '@/types'
import type { BorradorRevisionCaptura, DatosRevisionCaptura, PendienteCapturaV2 } from '@/types/capturaRapida'
import { buscarCatalogoVenta, quitarDuplicadosInventario, type ArticuloCatalogoVenta } from '@/utils/catalogoVenta'
import { normalizarCodigoBarras } from '@/utils/busqueda'

export type ResultadoClasificacion =
  | { tipo: 'inventario'; codigo: string; producto: Producto; catalogo: ArticuloCatalogoVenta[]; errorCatalogo?: string }
  | { tipo: 'catalogo'; codigo: string; candidato: ArticuloCatalogoVenta }
  | { tipo: 'multiples'; codigo: string; inventario: Producto[]; catalogo: ArticuloCatalogoVenta[]; errorCatalogo?: string }
  | { tipo: 'desconocido'; codigo: string; errorCatalogo?: string }

export interface PendienteCapturaV1 { id: string; codigoEscaneado: string; observaciones?: string; createdAt: string }
export interface MetricasSesionCaptura {
  inicioEnMs: number
  revisadosIds: string[]
  nuevosIds: string[]
  pendientesIds: string[]
  etiquetasIds: string[]
}

const uuid = () => typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : `captura-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

const datosVacios = (codigoBarras = ''): DatosRevisionCaptura => ({
  nombre: '', referencia: '', proveedor: '', precio: null, costo: null, stock: 0,
  codigoBarras, compatibilidades: [], tipo: 'OTROS', stockMinimo: 5, ubicacion: '',
  imagenUrl: '', imagenThumbnailUrl: '',
})

export const crearOperacionCaptura = () => ({
  solicitudCreacionId: uuid(), idempotenciaStockId: uuid(), productoCreadoId: null, pasosCompletados: [],
} satisfies BorradorRevisionCaptura['operacion'])

export function crearBorradorRevision({ codigo, producto = null, catalogo = null }: {
  codigo: string
  producto?: Producto | null
  catalogo?: ArticuloCatalogoVenta | null
}): BorradorRevisionCaptura {
  const origen = producto ? 'INVENTARIO' : catalogo ? 'CATALOGO' : 'DESCONOCIDO'
  const original: DatosRevisionCaptura = producto ? {
    nombre: producto.nombre || '', referencia: catalogo?.codigo_original || '', proveedor: producto.proveedor || '',
    precio: Number(producto.precio), costo: producto.costo == null ? null : Number(producto.costo), stock: Number(producto.stock),
    codigoBarras: producto.codigo_barras || '', compatibilidades: catalogo?.compatibilidades || [], tipo: producto.tipo || 'OTROS',
    stockMinimo: Number(producto.stock_minimo ?? 5), ubicacion: producto.ubicacion || '', imagenUrl: producto.imagen_url || '',
    imagenThumbnailUrl: producto.imagen_thumbnail_url || '',
  } : catalogo ? {
    nombre: catalogo.nombre || '', referencia: catalogo.codigo_original || '', proveedor: catalogo.proveedor_nombre || '',
    precio: catalogo.precio_venta == null ? null : Number(catalogo.precio_venta), costo: null, stock: 0,
    codigoBarras: catalogo.codigo_barras || '', compatibilidades: catalogo.compatibilidades || [], tipo: catalogo.categoria || 'OTROS',
    stockMinimo: 5, ubicacion: '', imagenUrl: catalogo.imagen_url || '', imagenThumbnailUrl: catalogo.imagen_thumbnail_url || '',
  } : datosVacios(codigo)
  return {
    codigoEscaneado: codigo, origen, producto, catalogo, original, propuesta: structuredClone(original),
    motivos: [], observaciones: '', pendienteId: null, operacion: crearOperacionCaptura(),
  }
}

function coincideBarcodeExacto(producto: Producto, codigoNormalizado: string): boolean {
  return Boolean(producto.codigo_barras) && normalizarCodigoBarras(producto.codigo_barras || '') === codigoNormalizado
}
const coincideCodigoFastLook = (producto: Producto, codigo: string) => (producto.codigo ?? '').trim().toUpperCase() === codigo.toUpperCase()

export function clasificarInventario(productosActivos: readonly Producto[], productosPorCodigoBarras: ReadonlyMap<string, Producto>, productosPorClave: ReadonlyMap<string, Producto>, codigo: string): Producto[] {
  const normalizado = normalizarCodigoBarras(codigo)
  if (!normalizado) return []
  const encontrados = new Map<string, Producto>()
  const porBarcode = productosPorCodigoBarras.get(normalizado)
  if (porBarcode && !porBarcode.archivado) encontrados.set(porBarcode.id, porBarcode)
  const porClave = productosPorClave.get(normalizado.toUpperCase())
  if (porClave && !porClave.archivado) encontrados.set(porClave.id, porClave)
  if (encontrados.size === 0 && normalizado.length >= 6) {
    for (const producto of productosActivos) {
      if (coincideBarcodeExacto(producto, normalizado) || coincideCodigoFastLook(producto, normalizado)) encontrados.set(producto.id, producto)
      if (encontrados.size >= 5) break
    }
  }
  return [...encontrados.values()]
}

async function consultarCatalogo(supabase: SupabaseClient, codigo: string) {
  const porCodigo = await buscarCatalogoVenta(supabase, { codigos: [codigo], limite: 12 })
  return porCodigo.productos.length > 0 ? porCodigo.productos : (await buscarCatalogoVenta(supabase, { texto: codigo, limite: 12 })).productos
}

export async function clasificarEscaneo(codigo: string, deps: {
  productosActivos: readonly Producto[]
  productosPorCodigoBarras: ReadonlyMap<string, Producto>
  productosPorClave: ReadonlyMap<string, Producto>
  supabase: SupabaseClient
}): Promise<ResultadoClasificacion> {
  const normalizado = normalizarCodigoBarras(codigo)
  if (!normalizado) return { tipo: 'desconocido', codigo }
  const inventario = clasificarInventario(deps.productosActivos, deps.productosPorCodigoBarras, deps.productosPorClave, normalizado)
  let catalogo: ArticuloCatalogoVenta[] = []
  let errorCatalogo: string | undefined
  try { catalogo = await consultarCatalogo(deps.supabase, normalizado) }
  catch (error) { errorCatalogo = error instanceof Error ? error.message : 'No fue posible consultar el catálogo de proveedores.' }

  const idsVinculados = catalogo.map((item) => item.inventario_producto_id).filter((id): id is string => Boolean(id))
  const vinculado = deps.productosActivos.find((producto) => idsVinculados.includes(producto.id))
  if (vinculado) return { tipo: 'inventario', codigo: normalizado, producto: vinculado, catalogo: catalogo.filter((item) => item.inventario_producto_id === vinculado.id), ...(errorCatalogo ? { errorCatalogo } : {}) }
  if (inventario.length === 1) {
    const barcodeInventario = normalizarCodigoBarras(inventario[0].codigo_barras || '')
    const relacionados = catalogo.filter((item) => item.inventario_producto_id === inventario[0].id || (barcodeInventario && normalizarCodigoBarras(item.codigo_barras || '') === barcodeInventario))
    return { tipo: 'inventario', codigo: normalizado, producto: inventario[0], catalogo: relacionados, ...(errorCatalogo ? { errorCatalogo } : {}) }
  }
  const catalogoFiltrado = quitarDuplicadosInventario(catalogo, new Set(inventario.map((producto) => producto.id)))
  if (inventario.length === 0 && catalogoFiltrado.length === 0) return { tipo: 'desconocido', codigo: normalizado, ...(errorCatalogo ? { errorCatalogo } : {}) }
  if (inventario.length === 0 && catalogoFiltrado.length === 1 && catalogoFiltrado[0].coincidencia === 'EXACTA') return { tipo: 'catalogo', codigo: normalizado, candidato: catalogoFiltrado[0] }
  return { tipo: 'multiples', codigo: normalizado, inventario, catalogo: catalogoFiltrado, ...(errorCatalogo ? { errorCatalogo } : {}) }
}

export function detectarDuplicadoAntesDeCrear(productos: readonly Producto[], codigoBarras: string | null | undefined): Producto | null {
  const normalizado = normalizarCodigoBarras(codigoBarras || '')
  return normalizado ? productos.find((producto) => !producto.archivado && coincideBarcodeExacto(producto, normalizado)) || null : null
}

export function migrarPendientesCaptura(crudo: unknown): PendienteCapturaV2[] {
  if (!Array.isArray(crudo)) return []
  return crudo.flatMap((valor): PendienteCapturaV2[] => {
    if (!valor || typeof valor !== 'object') return []
    const item = valor as Partial<PendienteCapturaV2 & PendienteCapturaV1>
    if (!item.id || !item.codigoEscaneado) return []
    if (item.version === 2 && item.original && item.propuesta && item.operacion) return [item as PendienteCapturaV2]
    const fecha = typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString()
    const vacio = datosVacios(item.codigoEscaneado)
    return [{ version: 2, id: item.id, codigoEscaneado: item.codigoEscaneado, origen: 'DESCONOCIDO', productoId: null,
      catalogoProductoId: null, original: vacio, propuesta: structuredClone(vacio), motivos: ['OTRO'], observaciones: item.observaciones || '',
      estado: 'PENDIENTE', errores: [], operacion: crearOperacionCaptura(), createdAt: fecha, updatedAt: fecha, resolvedAt: null }]
  })
}

const formulaExcel = /^[\t\r\n ]*[=+\-@]/
const celdaCsv = (valor: unknown) => {
  let texto = valor == null ? '' : Array.isArray(valor) ? valor.join(' | ') : String(valor)
  if (formulaExcel.test(texto)) texto = `'${texto}`
  return /[",\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto
}

export function pendientesACsv(pendientes: readonly PendienteCapturaV2[]): string {
  const campos: Array<keyof DatosRevisionCaptura> = ['nombre', 'referencia', 'proveedor', 'precio', 'costo', 'stock', 'codigoBarras', 'compatibilidades', 'tipo', 'stockMinimo', 'ubicacion', 'imagenUrl', 'imagenThumbnailUrl']
  const cabecera = ['id', 'estado', 'origen', 'codigo_escaneado', 'producto_id', 'catalogo_producto_id', ...campos.map((campo) => `original_${campo}`), ...campos.map((campo) => `propuesta_${campo}`), 'motivos', 'observaciones', 'errores', 'created_at', 'updated_at', 'resolved_at']
  const filas = pendientes.map((pendiente) => [pendiente.id, pendiente.estado, pendiente.origen, pendiente.codigoEscaneado, pendiente.productoId, pendiente.catalogoProductoId, ...campos.map((campo) => pendiente.original[campo]), ...campos.map((campo) => pendiente.propuesta[campo]), pendiente.motivos, pendiente.observaciones, pendiente.errores, pendiente.createdAt, pendiente.updatedAt, pendiente.resolvedAt].map(celdaCsv).join(','))
  return [cabecera.join(','), ...filas].join('\r\n')
}

export function descargarCsvEnNavegador(contenido: string, nombreArchivo: string): void {
  if (typeof window === 'undefined') return
  const blob = new Blob(['\uFEFF' + contenido], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url; anchor.download = nombreArchivo; anchor.rel = 'noopener'
  document.body.appendChild(anchor); anchor.click(); document.body.removeChild(anchor)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export const calcularPromedioPorHora = (procesados: number, inicioEnMs: number, ahoraEnMs: number) => {
  const horas = Math.max(0, ahoraEnMs - inicioEnMs) / 3_600_000
  return horas > 0 && procesados > 0 ? Math.round(procesados / horas) : 0
}
export function formatearDuracionSesion(inicioEnMs: number, ahoraEnMs: number): string {
  const total = Math.max(0, Math.round((ahoraEnMs - inicioEnMs) / 1000))
  const pad = (numero: number) => numero.toString().padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}
