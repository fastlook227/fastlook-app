// «Enviar a caja principal»: serializa el carrito del teléfono y lo reconstruye en la caja revalidando precio y
// disponibilidad. Transferir nunca cobra ni toca inventario: la caja cobra con el flujo normal (venta flexible + POS).
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarritoLinea, MotivoPrecio, Producto } from '../types/index.ts'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { crearLineaCatalogo, crearLineaInventario, esLineaCatalogo, esLineaInventario, obtenerPrecioLinea } from './carritoMixto.ts'

export type LineaCarritoCaja =
  | { tipo: 'inventario'; producto_id: string; codigo: string; nombre: string; cantidad: number; precio_unitario: number; precio_lista: number; motivo_precio?: MotivoPrecio }
  | { tipo: 'catalogo'; catalogo_producto_id: string; codigo: string; nombre: string; proveedor: string; imagen_url?: string | null; imagen_thumbnail_url?: string | null; cantidad: number; precio_unitario: number; precio_lista: number; motivo_precio?: MotivoPrecio }
  | { tipo: 'personalizado'; tipo_personalizado: string; nombre: string; resumen: string; configuracion: Record<string, unknown>; cantidad: number; precio_unitario: number }
export interface CarritoCajaPendiente { id: string; nombre: string; lineas: LineaCarritoCaja[]; total_propuesto: number; enviado_por: string; enviado_por_nombre: string; created_at: string; expira_at: string }
export interface EnvioPropio { id: string; nombre: string; total_propuesto: number; articulos: number; estado: 'PENDIENTE' | 'ACEPTADO' | 'RECHAZADO' | 'CANCELADO' | 'CADUCADO'; atendido_por_nombre: string | null; motivo: string | null; created_at: string }
export interface InfoCatalogoActual { id: string; precio_venta: number | null; ambiguo: boolean; inventario_producto_id: string | null; imagen_url?: string | null; imagen_thumbnail_url?: string | null }

const dinero = (n: number) => Math.round(Number(n) * 100) / 100
const conMotivo = <T extends object>(base: T, motivo?: MotivoPrecio) => motivo ? { ...base, motivo_precio: motivo } : base

export function serializarCarritoCaja(carrito: readonly CarritoLinea[]): LineaCarritoCaja[] {
  return carrito.map((l): LineaCarritoCaja => {
    if (esLineaInventario(l)) return conMotivo({ tipo: 'inventario' as const, producto_id: l.producto.id, codigo: String(l.producto.codigo ?? ''), nombre: l.producto.nombre, cantidad: l.cantidad, precio_unitario: dinero(obtenerPrecioLinea(l)), precio_lista: dinero(Number(l.producto.precio)) }, l.motivoPrecio)
    if (esLineaCatalogo(l)) return conMotivo({ tipo: 'catalogo' as const, catalogo_producto_id: l.catalogoProductoId, codigo: l.codigo, nombre: l.nombre, proveedor: l.proveedor, imagen_url: l.imagenUrl ?? null, imagen_thumbnail_url: l.imagenThumbnailUrl ?? null, cantidad: l.cantidad, precio_unitario: dinero(l.precioUnitarioCobrado), precio_lista: dinero(l.precioLista) }, l.motivoPrecio)
    return { tipo: 'personalizado', tipo_personalizado: l.tipoPersonalizado, nombre: l.nombre, resumen: l.resumen, configuracion: l.configuracion, cantidad: l.cantidad, precio_unitario: dinero(l.precioUnitarioMostrado) }
  })
}

// Misma firma = mismo envío: se reutiliza la clave (reintento sin duplicar). Si el carrito cambió, es otro envío.
export const firmaCarritoCaja = (nombre: string, lineas: readonly LineaCarritoCaja[]) => JSON.stringify([nombre, lineas])

/** Reconstruye el carrito en la caja con los datos VIGENTES. Nunca inventa: lo que ya no existe, está archivado, es
 *  ambiguo o no tiene precio se omite con aviso. Un precio propuesto con motivo se conserva (el servidor lo vuelve a
 *  validar al cobrar); sin motivo, se usa el precio oficial actual. */
export function reconstruirCarritoCaja(lineas: readonly LineaCarritoCaja[], productos: readonly Producto[], catalogo: ReadonlyMap<string, InfoCatalogoActual>, nuevoId: () => string) {
  const carrito: CarritoLinea[] = [], avisos: string[] = []
  const porId = new Map(productos.filter((p) => p.archivado !== true).map((p) => [p.id, p]))
  const inventario = (p: Producto, l: { nombre: string; cantidad: number; precio_unitario: number; precio_lista: number; motivo_precio?: MotivoPrecio }) => {
    const actual = dinero(Number(p.precio)), linea = crearLineaInventario(p, l.cantidad) as Extract<CarritoLinea, { tipoLinea: 'inventario' }>
    if (l.motivo_precio && dinero(l.precio_unitario) !== actual) {
      carrito.push({ ...linea, precioUnitarioCobrado: dinero(l.precio_unitario), motivoPrecio: l.motivo_precio })
      if (dinero(l.precio_lista) !== actual) avisos.push(`${p.nombre}: el precio oficial cambió a $${actual.toFixed(2)}; se conserva el precio propuesto $${dinero(l.precio_unitario).toFixed(2)} (${l.motivo_precio}). Revísalo antes de cobrar.`)
    } else {
      carrito.push(linea)
      if (dinero(l.precio_unitario) !== actual) avisos.push(`${p.nombre}: precio actualizado de $${dinero(l.precio_unitario).toFixed(2)} a $${actual.toFixed(2)}.`)
    }
    if (Number(p.stock) < l.cantidad) avisos.push(`${p.nombre}: existencia ${p.stock} para ${l.cantidad} pza(s).`)
  }
  for (const l of lineas) {
    if (l.tipo === 'inventario') {
      const p = porId.get(l.producto_id)
      if (!p) { avisos.push(`${l.nombre}: ya no está disponible en el inventario; no se agregó.`); continue }
      inventario(p, l)
    } else if (l.tipo === 'catalogo') {
      const info = catalogo.get(l.catalogo_producto_id)
      if (info?.inventario_producto_id && porId.has(info.inventario_producto_id)) { inventario(porId.get(info.inventario_producto_id)!, l); avisos.push(`${l.nombre}: ahora está vinculado al inventario; se vende como producto FAST LOOK.`); continue }
      if (!info || info.ambiguo || info.precio_venta == null) { avisos.push(`${l.nombre} (${l.codigo}): ya no está disponible en el catálogo o no tiene precio; no se agregó.`); continue }
      const lista = dinero(info.precio_venta), propuesto = l.motivo_precio && dinero(l.precio_unitario) !== lista
      carrito.push(crearLineaCatalogo({ idLocal: `catalogo:${l.catalogo_producto_id}`, catalogoProductoId: l.catalogo_producto_id, codigo: l.codigo, nombre: l.nombre, proveedor: l.proveedor,
        imagenUrl: info.imagen_url ?? l.imagen_url ?? null, imagenThumbnailUrl: info.imagen_thumbnail_url ?? l.imagen_thumbnail_url ?? null, precioLista: lista,
        precioUnitarioCobrado: propuesto ? dinero(l.precio_unitario) : lista, cantidad: l.cantidad, ...(propuesto ? { motivoPrecio: l.motivo_precio } : {}) }))
      if (!propuesto && dinero(l.precio_unitario) !== lista) avisos.push(`${l.nombre}: precio actualizado de $${dinero(l.precio_unitario).toFixed(2)} a $${lista.toFixed(2)}.`)
    } else {
      carrito.push({ tipoLinea: 'personalizado', idLocal: nuevoId(), tipoPersonalizado: l.tipo_personalizado as Extract<CarritoLinea, { tipoLinea: 'personalizado' }>['tipoPersonalizado'], nombre: l.nombre, resumen: l.resumen, configuracion: l.configuracion, precioUnitarioMostrado: dinero(l.precio_unitario), cantidad: l.cantidad })
    }
  }
  return { carrito, avisos }
}

const mensaje = (error: { code?: string; message?: string } | null, defecto: string) => error?.code === 'PGRST202'
  ? 'La transferencia de carritos aún no está instalada (falta fastlook_carritos_caja.sql).'
  : (error?.message?.match(/^[A-Z_]+: (.+)$/)?.[1] ?? defecto)

export async function enviarCarritoCaja(cliente: SupabaseClient, clave: string, nombre: string, lineas: LineaCarritoCaja[]) {
  const { data, error } = await cliente.rpc('enviar_carrito_caja', { p_clave_envio: clave, p_nombre: nombre, p_lineas: lineas })
  if (error) throw new Error(mensaje(error, 'No se pudo enviar el carrito.'))
  return data as { id: string; estado: string; total_propuesto: number }
}
export async function bandejaCarritosCaja(cliente: SupabaseClient) {
  const { data, error } = await cliente.rpc('carritos_caja_bandeja')
  if (error) throw Object.assign(new Error(mensaje(error, 'No se pudo consultar la bandeja de carritos.')), { noInstalado: error.code === 'PGRST202' })
  return data as { pendientes: CarritoCajaPendiente[]; mis_envios: EnvioPropio[] }
}
export async function tomarCarritoCaja(cliente: SupabaseClient, id: string) {
  const { data, error } = await cliente.rpc('tomar_carrito_caja', { p_id: id })
  if (error) throw new Error(mensaje(error, 'No se pudo aceptar el carrito.'))
  return data as CarritoCajaPendiente
}
export async function cerrarCarritoCaja(cliente: SupabaseClient, id: string, accion: 'RECHAZAR' | 'CANCELAR', motivo?: string) {
  const { error } = await cliente.rpc('cerrar_carrito_caja', { p_id: id, p_accion: accion, p_motivo: motivo ?? null })
  if (error) throw new Error(mensaje(error, 'No se pudo actualizar el carrito.'))
}
