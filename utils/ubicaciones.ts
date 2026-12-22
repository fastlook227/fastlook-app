import type { Producto } from '@/types'
import type { DistribucionMapa, MuebleSh3d } from '@/utils/mapa3d'
import type { AsignacionUbicacion, PanelUbicaciones, RolUbicacion, TipoUbicacion, Ubicacion } from '@/types/ubicaciones'

export const BUCKET_FOTOS_UBICACIONES = 'ubicaciones'
export const MAX_BYTES_FOTO_UBICACION = 1_500_000
export const MIME_FOTOS_UBICACION = new Set(['image/webp', 'image/jpeg'])
export const extensionFotoUbicacion = (mime: string) => mime === 'image/webp' ? 'webp' : 'jpg'
export const rutaFotoUbicacionValida = (ruta: string) => /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/(foto|thumb)\.(webp|jpg)$/i.test(ruta)

export const TIPOS_UBICACION: { valor: TipoUbicacion; etiqueta: string }[] = [
  { valor: 'ESTABLECIMIENTO', etiqueta: 'Establecimiento' }, { valor: 'ZONA', etiqueta: 'Zona' }, { valor: 'MUEBLE', etiqueta: 'Mueble' },
  { valor: 'NIVEL', etiqueta: 'Nivel / fila' }, { valor: 'COMPARTIMENTO', etiqueta: 'Compartimento' },
]
export const ETIQUETA_ROL: Record<RolUbicacion, string> = { PRINCIPAL: 'Principal', SECUNDARIA: 'Secundaria', ALMACEN: 'Almacenamiento' }
const ORDEN_ROL: Record<RolUbicacion, number> = { PRINCIPAL: 0, SECUNDARIA: 1, ALMACEN: 2 }

/** minúsculas, sin acentos, espacios simples */
export const normalizarBusqueda = (texto: string | null | undefined) =>
  (texto || '').toLocaleLowerCase('es-MX').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()
/** también sin espacios, guiones ni puntos: «v1 a2» = «V1-A2», «ft 150» = «FT150» */
const compactar = (texto: string) => texto.replace(/[\s\-_./]+/g, '')

export interface IndiceUbicaciones {
  porId: Map<string, Ubicacion>
  hijos: Map<string | null, Ubicacion[]>
  porProducto: Map<string, AsignacionUbicacion[]>
  porUbicacion: Map<string, AsignacionUbicacion[]>
  alias: Map<string, string>
}

export function indexarUbicaciones(panel: PanelUbicaciones): IndiceUbicaciones {
  const porId = new Map(panel.ubicaciones.map((u) => [u.id, u]))
  const hijos = new Map<string | null, Ubicacion[]>()
  for (const u of panel.ubicaciones) {
    const padre = u.padre_id && porId.has(u.padre_id) ? u.padre_id : null
    hijos.set(padre, [...(hijos.get(padre) || []), u])
  }
  const porProducto = new Map<string, AsignacionUbicacion[]>(), porUbicacion = new Map<string, AsignacionUbicacion[]>()
  for (const a of panel.asignaciones) {
    porProducto.set(a.producto_id, [...(porProducto.get(a.producto_id) || []), a])
    porUbicacion.set(a.ubicacion_id, [...(porUbicacion.get(a.ubicacion_id) || []), a])
  }
  for (const lista of porProducto.values()) lista.sort((a, b) => ORDEN_ROL[a.rol] - ORDEN_ROL[b.rol])
  return { porId, hijos, porProducto, porUbicacion, alias: new Map(panel.alias.map((a) => [a.producto_id, a.palabras])) }
}

/** Vitrina 1 › Fila A › A2 (de la raíz a la ubicación) */
export function rutaUbicacion(indice: IndiceUbicaciones, id: string): Ubicacion[] {
  const ruta: Ubicacion[] = []
  for (let actual = indice.porId.get(id); actual && ruta.length < 20; actual = actual.padre_id ? indice.porId.get(actual.padre_id) : undefined) ruta.unshift(actual)
  return ruta
}
export const textoRuta = (indice: IndiceUbicaciones, id: string) => rutaUbicacion(indice, id).map((u) => u.codigo).join(' › ')

/** ids de la ubicación y todo lo que contiene */
export function descendientes(indice: IndiceUbicaciones, id: string): Set<string> {
  const vistos = new Set<string>([id]); const pendientes = [id]
  while (pendientes.length) for (const h of indice.hijos.get(pendientes.pop()!) || []) if (!vistos.has(h.id)) { vistos.add(h.id); pendientes.push(h.id) }
  return vistos
}

const camposProducto = (p: Producto, alias?: string) =>
  normalizarBusqueda([p.nombre, p.codigo, p.codigo_barras, p.tipo, p.talla, p.certificacion, p.proveedor, alias].filter(Boolean).join(' '))

export interface ResultadoBusqueda { producto: Producto; asignaciones: AsignacionUbicacion[]; puntos: number }

/**
 * Busca en nombre, código, código de barras, tipo, talla, certificación, proveedor, alias y el código de la ubicación asignada.
 * Todas las palabras deben aparecer (en cualquier orden). Sin acentos, mayúsculas ni espacios.
 */
export function buscarProductos(productos: Producto[], indice: IndiceUbicaciones, consulta: string, limite = 40): ResultadoBusqueda[] {
  const palabras = normalizarBusqueda(consulta).split(' ').filter(Boolean)
  if (!palabras.length) return []
  const consultaCompacta = compactar(normalizarBusqueda(consulta))
  const resultados: ResultadoBusqueda[] = []
  for (const producto of productos) {
    if (producto.archivado) continue
    const asignaciones = indice.porProducto.get(producto.id) || []
    const codigosUbicacion = asignaciones.map((a) => indice.porId.get(a.ubicacion_id)?.codigo || '').join(' ')
    const texto = `${camposProducto(producto, indice.alias.get(producto.id))} ${normalizarBusqueda(codigosUbicacion)}`
    const compacto = compactar(texto)
    if (!palabras.every((w) => texto.includes(w) || compacto.includes(compactar(w))) && !compacto.includes(consultaCompacta)) continue
    const codigo = normalizarBusqueda(producto.codigo), nombre = normalizarBusqueda(producto.nombre)
    const puntos = (compactar(codigo) === consultaCompacta || normalizarBusqueda(producto.codigo_barras) === normalizarBusqueda(consulta) ? 100 : 0)
      + (nombre.startsWith(palabras[0]) ? 20 : 0) + (palabras.every((w) => nombre.includes(w)) ? 10 : 0) + (asignaciones.length ? 2 : 0) + (Number(producto.stock) > 0 ? 1 : 0)
    resultados.push({ producto, asignaciones, puntos })
  }
  return resultados.sort((a, b) => b.puntos - a.puntos || a.producto.nombre.localeCompare(b.producto.nombre, 'es')).slice(0, limite)
}

/** ubicaciones cuyo código o nombre coincide (para «V1-A2», «Z7», «vitrina 1») */
export function buscarUbicaciones(indice: IndiceUbicaciones, consulta: string, limite = 8): Ubicacion[] {
  const n = normalizarBusqueda(consulta), c = compactar(n)
  if (!n) return []
  return [...indice.porId.values()]
    .filter((u) => compactar(normalizarBusqueda(u.codigo)) === c || compactar(normalizarBusqueda(u.codigo)).startsWith(c) || normalizarBusqueda(u.nombre).includes(n))
    .sort((a, b) => Number(compactar(normalizarBusqueda(b.codigo)) === c) - Number(compactar(normalizarBusqueda(a.codigo)) === c) || a.codigo.localeCompare(b.codigo))
    .slice(0, limite)
}

export const productosSinUbicacion = (productos: Producto[], indice: IndiceUbicaciones) =>
  productos.filter((p) => !p.archivado && !indice.porProducto.get(p.id)?.length)

/**
 * Productos vigentes bajo un mueble o zona: recorre los compartimentos descendientes en orden de ruta,
 * deduplica por producto (una etiqueta por producto aunque esté en varios compartimentos) e ignora archivados.
 * No filtra por stock: aun con stock 0 debe poder imprimirse una etiqueta. Sólo lectura.
 */
export function productosPorZona(
  indice: IndiceUbicaciones,
  productosPorId: ReadonlyMap<string, Producto>,
  raizId: string,
): { productos: Producto[]; porProductoUbicaciones: Map<string, string[]>; compartimientos: number } {
  const idsDescendientes = descendientes(indice, raizId)
  const ordenadas = [...idsDescendientes]
    .map((id) => indice.porId.get(id))
    .filter((u): u is Ubicacion => !!u && u.activa)
    .sort((a, b) => a.codigo.localeCompare(b.codigo, 'es'))
  const vistos = new Set<string>()
  const productos: Producto[] = []
  const porProductoUbicaciones = new Map<string, string[]>()
  const compartimientosConProductos = new Set<string>()
  for (const ubicacion of ordenadas) {
    const asignaciones = indice.porUbicacion.get(ubicacion.id) || []
    for (const a of asignaciones) {
      const p = productosPorId.get(a.producto_id)
      if (!p || p.archivado) continue
      compartimientosConProductos.add(ubicacion.id)
      const existentes = porProductoUbicaciones.get(a.producto_id)
      if (existentes) {
        if (!existentes.includes(ubicacion.codigo)) existentes.push(ubicacion.codigo)
      } else {
        porProductoUbicaciones.set(a.producto_id, [ubicacion.codigo])
      }
      if (!vistos.has(a.producto_id)) { vistos.add(a.producto_id); productos.push(p) }
    }
  }
  return { productos, porProductoUbicaciones, compartimientos: compartimientosConProductos.size }
}

/**
 * Productos vigentes asignados a una ubicación, deduplicados por producto y ordenados por código FAST LOOK.
 * Se lee en el momento: si cambia una asignación, la siguiente llamada refleja el cambio.
 * Sólo lectura; nunca toca existencias, precios ni ventas.
 */
export function productosDeUbicacion(
  indice: IndiceUbicaciones,
  productosPorId: ReadonlyMap<string, Producto>,
  ubicacionId: string,
): { codigo: string; nombre: string }[] {
  const asignaciones = indice.porUbicacion.get(ubicacionId) || []
  const vistos = new Set<string>()
  const salida: { codigo: string; nombre: string }[] = []
  for (const a of asignaciones) {
    if (vistos.has(a.producto_id)) continue
    const p = productosPorId.get(a.producto_id)
    if (!p || p.archivado) continue
    vistos.add(a.producto_id)
    salida.push({ codigo: p.codigo, nombre: p.nombre })
  }
  return salida.sort((a, b) => a.codigo.localeCompare(b.codigo, 'es'))
}

/** ubicaciones activas sin productos propios ni dentro de ellas */
export function ubicacionesVacias(indice: IndiceUbicaciones): Ubicacion[] {
  return [...indice.porId.values()].filter((u) => u.activa && ![...descendientes(indice, u.id)].some((id) => indice.porUbicacion.get(id)?.length))
}

/** Nunca afirma presencia física si nadie la ha confirmado. */
export function textoConfirmacion(a: Pick<AsignacionUbicacion, 'confirmado_at' | 'confirmado_por_nombre'>, ahora = new Date()) {
  if (!a.confirmado_at) return 'Sin confirmación física'
  const dias = Math.floor((ahora.getTime() - new Date(a.confirmado_at).getTime()) / 86_400_000)
  const cuando = dias <= 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${dias} días`
  return `Visto ${cuando}${a.confirmado_por_nombre ? ` por ${a.confirmado_por_nombre}` : ''}`
}

// ---------- Mapa 3D y etiquetas QR ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** ?ubicacion=<uuid> en la dirección de FAST LOOK (lo que abre una etiqueta QR). */
export const ubicacionDeUrl = (search: string) => {
  const id = new URLSearchParams(search).get('ubicacion')?.trim() || ''
  return UUID.test(id) ? id.toLowerCase() : null
}
/** Dirección oficial de FAST LOOK: la que llevan impresas las etiquetas QR, abra quien abra la app (PC, teléfono o localhost). */
export const ORIGEN_OFICIAL_FASTLOOK = 'https://fastlook-app.vercel.app'
/** Dirección permanente que lleva la etiqueta: el id interno no cambia aunque cambien el código o el nombre. */
export const urlEtiquetaUbicacion = (origen: string, id: string) => `${origen.replace(/\/+$/, '')}/?ubicacion=${id}`
/** Una etiqueta impresa debe apuntar a la dirección pública real, nunca a localhost ni a una IP de la red local. */
export const origenValidoParaEtiquetas = (origen: string) => {
  try {
    const u = new URL(origen)
    return u.protocol === 'https:' && !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/i.test(u.hostname)
  } catch { return false }
}
/**
 * Lee lo escaneado: la dirección de una etiqueta nueva (?ubicacion=<uuid>) o el formato de la etiqueta de prueba M2
 * (FASTLOOK:UBI:<uuid>). Sólo devuelve el id; quien llama comprueba que la ubicación exista.
 */
export function idUbicacionDeQr(texto: string): string | null {
  const limpio = texto.trim()
  const antiguo = /^FASTLOOK:UBI:([0-9a-f-]{36})$/i.exec(limpio)
  if (antiguo && UUID.test(antiguo[1])) return antiguo[1].toLowerCase()
  try { return ubicacionDeUrl(new URL(limpio).search) } catch { return null }
}

export interface ReferenciaMapaUbicacion { objeto_id?: string; punto?: [number, number, number]; desde: Ubicacion; heredada: boolean }
const leerReferencia = (valor: unknown): { objeto_id?: string; punto?: [number, number, number] } | null => {
  if (!valor || typeof valor !== 'object') return null
  const r = valor as Record<string, unknown>
  if (r.version !== 1) return null
  const objeto_id = typeof r.objeto_id === 'string' && r.objeto_id ? r.objeto_id : undefined
  const punto = Array.isArray(r.punto) && r.punto.length === 3 && r.punto.every((n) => typeof n === 'number' && Number.isFinite(n)) ? r.punto as [number, number, number] : undefined
  return objeto_id || punto ? { objeto_id, punto } : null
}
/** Dónde mostrar una ubicación en el mapa: la suya o la de la ubicación superior más cercana (un compartimento hereda su mueble). */
export function referenciaMapaDe(indice: IndiceUbicaciones, id: string): ReferenciaMapaUbicacion | null {
  const ruta = rutaUbicacion(indice, id)
  for (let i = ruta.length - 1; i >= 0; i--) {
    const r = leerReferencia(ruta[i].referencia_3d)
    if (r) return { ...r, desde: ruta[i], heredada: i !== ruta.length - 1 }
  }
  return null
}
/** Ubicaciones vinculadas directamente a un objeto del modelo 3D. */
export const ubicacionesDeObjeto = (indice: IndiceUbicaciones, objetoId: string) =>
  [...indice.porId.values()].filter((u) => leerReferencia(u.referencia_3d)?.objeto_id === objetoId)
/** Marcadores (puntos) registrados para dibujar en el mapa. */
export const marcadoresMapa = (indice: IndiceUbicaciones) =>
  [...indice.porId.values()].flatMap((u) => { const r = leerReferencia(u.referencia_3d); return u.activa && r?.punto ? [{ id: u.id, punto: r.punto }] : [] })

/** Compartimento invisible en 3D con la caja real del mueble que lo contiene (jamás inventada). */
export interface ContornoCompartimento { ubicacion: Ubicacion; mueble: MuebleSh3d }
/**
 * Compartimentos activos que NO tienen representación propia (VOLUMEN) en el modelo 3D.
 * `conContorno`: heredan de un mueble real del modelo — se dibuja un contorno punteado alrededor de ese mueble.
 * `sinPosicion`: sin referencia válida o apuntando a un objeto que ya no existe en el modelo — se listan para asociar manualmente.
 * Nunca se calcula ni se persiste una posición aproximada: sólo se reutilizan coordenadas reales.
 */
export function compartimentosInvisibles(
  indice: IndiceUbicaciones,
  distribucion: DistribucionMapa,
): { conContorno: ContornoCompartimento[]; sinPosicion: Ubicacion[] } {
  const porObjeto = new Map(distribucion.muebles.map((m) => [m.id, m]))
  const conContorno: ContornoCompartimento[] = []
  const sinPosicion: Ubicacion[] = []
  for (const u of indice.porId.values()) {
    if (u.tipo !== 'COMPARTIMENTO' || !u.activa) continue
    const ref = referenciaMapaDe(indice, u.id)
    const mueble = ref?.objeto_id ? porObjeto.get(ref.objeto_id) : undefined
    // Ya se dibuja como caja clickable en el motor: no está «invisible».
    if (mueble?.tipo === 'VOLUMEN') continue
    if (mueble && (mueble.tipo === 'MUEBLE' || mueble.tipo === 'GRUPO')) conContorno.push({ ubicacion: u, mueble })
    else sinPosicion.push(u)
  }
  conContorno.sort((a, b) => a.ubicacion.codigo.localeCompare(b.ubicacion.codigo, 'es'))
  sinPosicion.sort((a, b) => a.codigo.localeCompare(b.codigo, 'es'))
  return { conContorno, sinPosicion }
}

/** Dónde se puede guardar un producto desde un mueble: sus ubicaciones activas y todo lo que contienen, en orden de ruta. */
export function destinosDesde(indice: IndiceUbicaciones, raices: string[]): Ubicacion[] {
  const ids = new Set(raices.flatMap((id) => [...descendientes(indice, id)]))
  return [...ids].map((id) => indice.porId.get(id)).filter((u): u is Ubicacion => !!u?.activa)
    .sort((a, b) => textoRuta(indice, a.id).localeCompare(textoRuta(indice, b.id), 'es'))
}

/** Ubicaciones válidas de un producto para «¿Dónde está?» en ventas: sólo en ubicaciones activas, la principal primero. */
export function ubicacionesActivasDe(panel: Pick<PanelUbicaciones, 'ubicaciones' | 'asignaciones'>, productoId: string): { asignacion: AsignacionUbicacion; ubicacion: Ubicacion }[] {
  const activas = new Map(panel.ubicaciones.filter((u) => u.activa).map((u) => [u.id, u]))
  return panel.asignaciones.filter((a) => a.producto_id === productoId && activas.has(a.ubicacion_id))
    .map((a) => ({ asignacion: a, ubicacion: activas.get(a.ubicacion_id)! }))
    .sort((x, y) => ORDEN_ROL[x.asignacion.rol] - ORDEN_ROL[y.asignacion.rol] || x.ubicacion.codigo.localeCompare(y.ubicacion.codigo))
}

/**
 * Papel sugerido al guardar un producto en una ubicación: principal si todavía no tiene una;
 * si ya la tiene en otro lugar, secundaria (elegir principal ahí movería la principal actual).
 */
export function rolSugerido(indice: IndiceUbicaciones, productoId: string, ubicacionId: string): RolUbicacion {
  const principal = (indice.porProducto.get(productoId) || []).find((a) => a.rol === 'PRINCIPAL')
  return !principal || principal.ubicacion_id === ubicacionId ? 'PRINCIPAL' : 'SECUNDARIA'
}
