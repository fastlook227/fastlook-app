// Motor de reglas de precio (chicotes y balatas de disco). Puro y comprobable: SÓLO calcula y explica; no escribe nada.
// Aplicar un resultado exige una simulación aprobada por el dueño (scripts/simular_reglas_precios.mjs) y respeta la
// prioridad: precio manual de una venta > precio oficial aprobado > regla automática > costo × 1.30.
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { precioSugeridoProveedor } from './catalogoProveedores.ts'

export type ClaseRegla = 'CHICOTE' | 'CHICOTE_UNIVERSAL' | 'BALATA_DISCO_ESPECIAL' | 'BALATA_DISCO'
// CATEGORIA: lo dice la clasificación del proveedor (verificable). NOMBRE: sólo el texto del nombre (requiere revisión).
// LISTA: el dueño incluyó el código en la lista explícita del producto especial.
export type EvidenciaRegla = 'CATEGORIA' | 'NOMBRE' | 'LISTA'
export interface Clasificacion { clase: ClaseRegla; evidencia: EvidenciaRegla; revisar: boolean; motivo: string }
export interface ArticuloRegla { codigo: string; nombre: string; categoria?: string | null }

export const CHICOTE_COSTO_TOPE = 40
export const CHICOTE_PRECIO_FIJO = 45
export const BALATA_ESPECIAL_PRECIO = 45
export const BALATA_DISCO_PRECIO = 60

const normalizar = (texto: unknown) => String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim()
const CATEGORIA_CHICOTE = /^CHICOTES?\b/            // CEDIS: "CHICOTE ACELERADOR", "CHICOTE DE CLUTCH"…
const NOMBRE_CHICOTE = /^CHICOTES?\b/               // el nombre EMPIEZA por chicote: "PARA CHICOTE…" o "SOPORTE DE CHICOTE" no cuentan
const UNIVERSAL = /\bUNIVERSAL(ES)?\b/
const BALATA_DISCO = /\bBALATAS?\b.*\bDISCO\b/      // "BALATA DE DISCO…", "BALATA DE FRENO DELANTERO (DISCO)…"
const NO_ES_BALATA = /\b(PORTA ?BALATAS?|ZAPATAS?|TAMBOR)\b/

/** Clase de regla con su evidencia; null si ninguna regla aplica. Nunca afirma por una coincidencia accidental: un chicote
 *  sólo por nombre o una balata por nombre quedan marcados para revisión. Las balatas especiales sólo salen de la lista
 *  explícita de códigos que decida el dueño (no se infieren). */
export function clasificarRegla(a: ArticuloRegla, especiales: ReadonlySet<string> = new Set()): Clasificacion | null {
  const nombre = normalizar(a.nombre), categoria = normalizar(a.categoria), codigo = normalizar(a.codigo)
  if (especiales.has(codigo)) return { clase: 'BALATA_DISCO_ESPECIAL', evidencia: 'LISTA', revisar: false, motivo: 'Código en la lista del producto especial de balatas' }
  const chicotePorCategoria = CATEGORIA_CHICOTE.test(categoria), chicotePorNombre = NOMBRE_CHICOTE.test(nombre)
  if (chicotePorCategoria || chicotePorNombre) {
    const evidencia: EvidenciaRegla = chicotePorCategoria ? 'CATEGORIA' : 'NOMBRE'
    if (UNIVERSAL.test(nombre)) return { clase: 'CHICOTE_UNIVERSAL', evidencia, revisar: evidencia === 'NOMBRE', motivo: 'Chicote universal: excluido de la regla especial' }
    return { clase: 'CHICOTE', evidencia, revisar: evidencia === 'NOMBRE', motivo: evidencia === 'CATEGORIA' ? `Categoría del proveedor: ${categoria}` : 'Sólo por el nombre: confirma que es chicote' }
  }
  if (BALATA_DISCO.test(nombre) && !NO_ES_BALATA.test(nombre))
    return { clase: 'BALATA_DISCO', evidencia: 'NOMBRE', revisar: true, motivo: 'El nombre indica balata de disco; ningún proveedor la clasifica así' }
  return null
}

/** Precio por regla en pesos (centavos, mitad hacia arriba, como el resto del sistema), o null si la clase no tiene regla.
 *  Chicote: costo ≤ $40 → $45 tal cual (con costo de $34.62 a $40 el margen queda bajo 30 %: la simulación lo marca);
 *  costo > $40 → costo × 1.30. Balatas: el precio fijo nunca baja de costo × 1.30. */
export function precioPorRegla(clase: ClaseRegla, costo: number): number | null {
  if (!Number.isFinite(costo) || costo <= 0) return null
  const conMargen = precioSugeridoProveedor(costo)
  if (clase === 'CHICOTE') return costo <= CHICOTE_COSTO_TOPE ? CHICOTE_PRECIO_FIJO : conMargen
  if (clase === 'BALATA_DISCO_ESPECIAL') return Math.max(BALATA_ESPECIAL_PRECIO, conMargen)
  if (clase === 'BALATA_DISCO') return Math.max(BALATA_DISCO_PRECIO, conMargen)
  return null  // CHICOTE_UNIVERSAL: sin regla especial
}

/** Margen sobre costo en % con un decimal (30 = costo × 1.30): marca precios de regla por debajo del 30 %. */
export const margenSobreCosto = (precio: number, costo: number) => costo > 0 ? Math.round((precio / costo - 1) * 1000) / 10 : null

export type FuentePrecio = 'MANUAL_VENTA' | 'OFICIAL_APROBADO' | 'REGLA' | 'COSTO_X_1_30'
/** Prioridad única: el precio manual de una venta manda en ESA venta; un precio oficial aprobado nunca lo pisa una regla. */
export function resolverPrecio({ manual, aprobado, regla, costo }: { manual?: number | null; aprobado?: number | null; regla?: number | null; costo?: number | null }): { precio: number | null; fuente: FuentePrecio | null } {
  if (manual != null) return { precio: manual, fuente: 'MANUAL_VENTA' }
  if (aprobado != null) return { precio: aprobado, fuente: 'OFICIAL_APROBADO' }
  if (regla != null) return { precio: regla, fuente: 'REGLA' }
  if (costo != null && costo > 0) return { precio: precioSugeridoProveedor(costo), fuente: 'COSTO_X_1_30' }
  return { precio: null, fuente: null }
}
