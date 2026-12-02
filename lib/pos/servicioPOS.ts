import type { TicketPOS } from '@/utils/pos'
import type { EtiquetaTermica } from '@/utils/etiquetasTermicas'

export interface EstadoPOS { bridgeDisponible: boolean; impresoraDisponible: boolean; impresoraNombre: string | null; cajonConfigurado: boolean; cajonDisponible?: boolean; version?: string; etiquetas?: boolean; codigosBarras?: 'raster' | 'nativo' }
export interface ServicioPOS { obtenerEstado(): Promise<EstadoPOS>; imprimirTicket(ticket: TicketPOS): Promise<void>; abrirCajon(): Promise<void>; imprimirEtiquetas(etiquetas: EtiquetaTermica[], modo?: 'raster' | 'nativo'): Promise<{ etiquetas: number; modo: string }> }

const URL_BRIDGE = 'http://127.0.0.1:17891'
const TOKEN_KEY = 'fastlook_pos_bridge_token_v1'
const tokenLocal = () => window.localStorage.getItem(TOKEN_KEY) || ''
export const obtenerTokenPOSLocal = () => tokenLocal()
export const guardarTokenPOSLocal = (token: string) => window.localStorage.setItem(TOKEN_KEY, token.trim())

async function solicitar<T>(ruta: string, opciones?: RequestInit): Promise<T> {
  const respuesta = await fetch(`${URL_BRIDGE}${ruta}`, { ...opciones, signal: AbortSignal.timeout(ruta === '/status' ? 5000 : 15000), headers: { 'Content-Type': 'application/json', 'X-FastLook-POS-Token': tokenLocal(), ...opciones?.headers } })
  if (!respuesta.ok) {
    const detalle = await respuesta.json().catch(() => null) as { error?: string } | null
    throw new Error(detalle?.error || `POS_BRIDGE_${respuesta.status}`)
  }
  return respuesta.json() as Promise<T>
}

export const servicioPOSLocal: ServicioPOS = {
  obtenerEstado: () => solicitar<EstadoPOS>('/status'),
  imprimirTicket: async (ticket) => { await solicitar('/print', { method: 'POST', body: JSON.stringify({ ticket }) }) },
  abrirCajon: async () => { await solicitar('/drawer/open', { method: 'POST', body: '{}' }) },
  // Sólo imprime en la impresora de ESTA computadora (127.0.0.1): nunca abre el cajón ni registra ventas o movimientos.
  imprimirEtiquetas: (etiquetas, modo) => solicitar<{ etiquetas: number; modo: string }>('/labels', { method: 'POST', body: JSON.stringify(modo ? { etiquetas, modo } : { etiquetas }) }),
}
