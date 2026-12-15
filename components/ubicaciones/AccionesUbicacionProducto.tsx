'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { MapPin, MapPinPlus } from 'lucide-react'
import { encabezadosUbicaciones } from '@/components/ubicaciones/comun'
import { supabase } from '@/lib/supabase'
import type { Producto } from '@/types'
import type { PanelUbicaciones } from '@/types/ubicaciones'
import { ubicacionesActivasDe } from '@/utils/ubicaciones'

/**
 * Botones de ubicación en las tarjetas de venta: rojo «¿Dónde está?» (todos) si el producto tiene una ubicación activa;
 * azul «Asignar lugar» (sólo Admin, según la API) si no tiene ninguna. No tocan el carrito: sólo piden abrir «¿Dónde está?».
 * Las ubicaciones se leen una vez por sesión y se actualizan cada vez que «¿Dónde está?» recarga (p. ej. tras asignar).
 */
export const EVENTO_UBICAR_PRODUCTO = 'fastlook:ubicar-producto'
export interface SolicitudUbicarProducto { productoId: string; modo: 'ver' | 'asignar' }

let panelCompartido: PanelUbicaciones | null = null
let pedido: Promise<void> | null = null
let usuarioPanel: string | null | undefined
let generacion = 0
const oyentes = new Set<() => void>()
const suscribir = (fn: () => void) => { oyentes.add(fn); return () => { oyentes.delete(fn) } }
/** «¿Dónde está?» publica aquí cada panel que carga: así el botón azul pasa a rojo después de asignar. */
export const publicarPanelUbicaciones = (panel: PanelUbicaciones) => { panelCompartido = panel; for (const fn of oyentes) fn() }
const cargarUnaVez = () => {
  // Sin ubicaciones instaladas o sin sesión no hay botones (la venta sigue igual); se reintenta al iniciar sesión o en la siguiente pantalla de venta.
  const gen = generacion
  pedido ??= encabezadosUbicaciones().then((headers) => fetch('/api/ubicaciones', { headers, cache: 'no-store' }))
    .then(async (r) => { const b = await r.json().catch(() => null) as { panel?: PanelUbicaciones } | null; if (gen !== generacion) return; if (r.ok && b?.panel) publicarPanelUbicaciones(b.panel); else pedido = null })
    .catch(() => { if (gen === generacion) pedido = null })
}
// El panel (y «puede_asignar») es de quien inició sesión: al entrar otra persona se descarta y se vuelve a pedir.
if (typeof window !== 'undefined') supabase.auth.onAuthStateChange((_evento, sesion) => {
  const id = sesion?.user.id ?? null
  if (id === usuarioPanel) return
  usuarioPanel = id; generacion++; pedido = null; panelCompartido = null
  for (const fn of oyentes) fn()
  // Fuera del callback: getSession() dentro de él se queda esperando el candado de supabase-js.
  if (id) setTimeout(() => { if (oyentes.size && !panelCompartido) cargarUnaVez() }, 0)
})

export const pedirUbicarProducto = (detalle: SolicitudUbicarProducto) => window.dispatchEvent(new CustomEvent<SolicitudUbicarProducto>(EVENTO_UBICAR_PRODUCTO, { detail: detalle }))

export default function AccionesUbicacionProducto({ producto }: { producto: Producto }) {
  const panel = useSyncExternalStore(suscribir, () => panelCompartido, () => null)
  useEffect(() => { if (!panelCompartido) cargarUnaVez() }, [])
  if (!panel) return null
  const ubicaciones = ubicacionesActivasDe(panel, producto.id)
  if (ubicaciones.length) return <button type="button" className="fl-ubi-venta ver" onClick={() => pedirUbicarProducto({ productoId: producto.id, modo: 'ver' })}
    aria-label={`¿Dónde está ${producto.nombre}? ${ubicaciones[0].ubicacion.codigo}`}><MapPin aria-hidden /> ¿Dónde está? <small>{ubicaciones[0].ubicacion.codigo}{ubicaciones.length > 1 ? ` +${ubicaciones.length - 1}` : ''}</small></button>
  if (panel.puede_asignar) return <button type="button" className="fl-ubi-venta asignar" onClick={() => pedirUbicarProducto({ productoId: producto.id, modo: 'asignar' })}
    aria-label={`Asignar lugar a ${producto.nombre}`}><MapPinPlus aria-hidden /> Asignar lugar</button>
  return null
}
