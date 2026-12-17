import type { SupabaseClient } from '@supabase/supabase-js'
import type { Producto } from '@/types'
import { buscarCatalogoVenta, type ArticuloCatalogoVenta } from '@/utils/catalogoVenta'
import { normalizarCodigoBarras } from '@/utils/busqueda'

export type ResultadoClasificacion =
  | { tipo: 'inventario'; codigo: string; producto: Producto; errorCatalogo?: string }
  | { tipo: 'catalogo'; codigo: string; candidato: ArticuloCatalogoVenta }
  | { tipo: 'multiples'; codigo: string; inventario: Producto[]; catalogo: ArticuloCatalogoVenta[]; errorCatalogo?: string }
  | { tipo: 'desconocido'; codigo: string; errorCatalogo?: string }

export interface PendienteCaptura {
  id: string
  codigoEscaneado: string
  observaciones: string
  createdAt: string
}

export interface MetricasSesionCaptura {
  inicioEnMs: number
  revisadosIds: string[]
  nuevosIds: string[]
  pendientesIds: string[]
  etiquetasIds: string[]
}

function coincideBarcodeExacto(producto: Producto, codigoNormalizado: string): boolean {
  if (!producto.codigo_barras) return false
  return normalizarCodigoBarras(producto.codigo_barras) === codigoNormalizado
}

function coincideCodigoFastLook(producto: Producto, codigoNormalizado: string): boolean {
  return (producto.codigo ?? '').trim().toUpperCase() === codigoNormalizado.toUpperCase()
}

export function clasificarInventario(
  productosActivos: readonly Producto[],
  productosPorCodigoBarras: ReadonlyMap<string, Producto>,
  productosPorClave: ReadonlyMap<string, Producto>,
  codigo: string,
): Producto[] {
  const codigoNormalizado = normalizarCodigoBarras(codigo)
  if (!codigoNormalizado) return []
  const encontrados = new Map<string, Producto>()
  const porBarcode = productosPorCodigoBarras.get(codigoNormalizado)
  if (porBarcode && !porBarcode.archivado) encontrados.set(porBarcode.id, porBarcode)
  const porClave = productosPorClave.get(codigoNormalizado.toUpperCase())
  if (porClave && !porClave.archivado) encontrados.set(porClave.id, porClave)
  // Fallback para prefijos / coincidencias largas (p. ej. lector corta un dígito):
  if (encontrados.size === 0 && codigoNormalizado.length >= 6) {
    for (const p of productosActivos) {
      if (coincideBarcodeExacto(p, codigoNormalizado) || coincideCodigoFastLook(p, codigoNormalizado)) {
        encontrados.set(p.id, p)
        if (encontrados.size >= 5) break
      }
    }
  }
  return Array.from(encontrados.values())
}

export async function clasificarEscaneo(
  codigo: string,
  deps: {
    productosActivos: readonly Producto[]
    productosPorCodigoBarras: ReadonlyMap<string, Producto>
    productosPorClave: ReadonlyMap<string, Producto>
    supabase: SupabaseClient
  },
): Promise<ResultadoClasificacion> {
  const codigoNormalizado = normalizarCodigoBarras(codigo)
  if (!codigoNormalizado) return { tipo: 'desconocido', codigo }

  const inventario = clasificarInventario(deps.productosActivos, deps.productosPorCodigoBarras, deps.productosPorClave, codigoNormalizado)

  // Si hay hit exacto único en inventario y no hace falta mostrar más opciones, evitamos el round-trip al catálogo.
  if (inventario.length === 1) {
    return { tipo: 'inventario', codigo: codigoNormalizado, producto: inventario[0] }
  }

  // Consultamos catálogo. La búsqueda por códigos es exacta (codigo_original o codigo_barras);
  // hacemos además una búsqueda textual con el mismo código como texto por si el proveedor usa una referencia parecida.
  let catalogo: ArticuloCatalogoVenta[] = []
  let errorCatalogo: string | undefined
  try {
    const porCodigo = await buscarCatalogoVenta(deps.supabase, { codigos: [codigoNormalizado], limite: 12 })
    catalogo = porCodigo.productos
    if (catalogo.length === 0) {
      const porTexto = await buscarCatalogoVenta(deps.supabase, { texto: codigoNormalizado, limite: 12 })
      catalogo = porTexto.productos
    }
  } catch (causa) {
    errorCatalogo = causa instanceof Error ? causa.message : 'No fue posible consultar el catálogo de proveedores.'
  }

  if (inventario.length === 0 && catalogo.length === 0) {
    return { tipo: 'desconocido', codigo: codigoNormalizado, ...(errorCatalogo ? { errorCatalogo } : {}) }
  }

  if (inventario.length === 0 && catalogo.length === 1 && catalogo[0].coincidencia === 'EXACTA') {
    return { tipo: 'catalogo', codigo: codigoNormalizado, candidato: catalogo[0] }
  }

  return { tipo: 'multiples', codigo: codigoNormalizado, inventario, catalogo, ...(errorCatalogo ? { errorCatalogo } : {}) }
}

// Antes de crear un producto desde catálogo, comprobamos en la copia en memoria si ya existe uno con el mismo código de barras
// (producto o referencia idéntica). Devuelve el producto en conflicto si lo hay. No garantiza unicidad global: dos dispositivos
// creando el mismo barcode en segundos cercanos no están cubiertos por este chequeo (no hay UNIQUE en productos.codigo_barras).
export function detectarDuplicadoAntesDeCrear(
  productosActivos: readonly Producto[],
  codigoBarras: string | null | undefined,
): Producto | null {
  if (!codigoBarras) return null
  const cb = normalizarCodigoBarras(codigoBarras)
  if (!cb) return null
  for (const p of productosActivos) {
    if (!p.archivado && coincideBarcodeExacto(p, cb)) return p
  }
  return null
}

// Exportador CSV (RFC 4180) para pendientes de investigación. Se descarga en el navegador sin librerías.
export function pendientesACsv(pendientes: readonly PendienteCaptura[]): string {
  const cabecera = ['id', 'codigo_escaneado', 'observaciones', 'created_at']
  const escapar = (valor: string) => {
    if (/[",\r\n]/.test(valor)) return '"' + valor.replace(/"/g, '""') + '"'
    return valor
  }
  const filas = pendientes.map((p) => [p.id, p.codigoEscaneado, p.observaciones ?? '', p.createdAt].map(escapar).join(','))
  return [cabecera.join(','), ...filas].join('\r\n')
}

export function descargarCsvEnNavegador(contenido: string, nombreArchivo: string): void {
  if (typeof window === 'undefined') return
  // BOM UTF-8 para que Excel abra acentos correctamente.
  const bom = '﻿'
  const blob = new Blob([bom + contenido], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = nombreArchivo
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  // El navegador conserva la URL; liberarla tras el click.
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export function calcularPromedioPorHora(procesados: number, inicioEnMs: number, ahoraEnMs: number): number {
  const transcurridoMs = Math.max(0, ahoraEnMs - inicioEnMs)
  if (transcurridoMs < 1000 || procesados <= 0) return 0
  const horas = transcurridoMs / 3_600_000
  return Math.round(procesados / horas)
}

export function formatearDuracionSesion(inicioEnMs: number, ahoraEnMs: number): string {
  const totalSegundos = Math.max(0, Math.round((ahoraEnMs - inicioEnMs) / 1000))
  const horas = Math.floor(totalSegundos / 3600)
  const minutos = Math.floor((totalSegundos % 3600) / 60)
  const segundos = totalSegundos % 60
  const pad = (n: number) => n.toString().padStart(2, '0')
  return `${pad(horas)}:${pad(minutos)}:${pad(segundos)}`
}
