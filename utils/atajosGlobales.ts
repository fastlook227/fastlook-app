// Atajos globales de Windows (AutoHotkey) → acciones de FAST LOOK. El script de atajos-windows/ no escribe letras ni Enter en
// la página: manda F13–F16, teclas que no existen en el teclado ni las usa Windows/Chrome, o abre la app con ?atajo=<acción>.
// Ctrl+Alt+V/B/C/Enter también funcionan directo en el navegador cuando el script no está instalado.
export type AccionAtajo = 'venta' | 'buscar' | 'carrito' | 'cobro'

const POR_TECLA_INTERNA: Record<string, AccionAtajo> = { F13: 'venta', F14: 'buscar', F15: 'carrito', F16: 'cobro' }
const POR_CODIGO: Record<string, AccionAtajo> = { KeyV: 'venta', KeyB: 'buscar', KeyC: 'carrito', Enter: 'cobro', NumpadEnter: 'cobro' }

export const accionDeTecla = (e: { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): AccionAtajo | null => {
  if (POR_TECLA_INTERNA[e.key]) return POR_TECLA_INTERNA[e.key]
  // `code` es la tecla física: funciona igual con distribución latinoamericana/española (Ctrl+Alt = AltGr).
  return e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey ? POR_CODIGO[e.code] ?? null : null
}

export const accionDeUrl = (search: string): AccionAtajo | null => {
  const valor = new URLSearchParams(search).get('atajo')
  return valor === 'venta' || valor === 'buscar' || valor === 'carrito' || valor === 'cobro' ? valor : null
}

// Nunca durante un cobro en curso, con la captura de efectivo abierta, con el ticket recién registrado o dictando un importe.
export const atajoPermitido = (estado: { procesando: boolean; capturandoEfectivo: boolean; ticketEnPantalla: boolean; dictando: boolean }) =>
  !estado.procesando && !estado.capturandoEfectivo && !estado.ticketEnPantalla && !estado.dictando

// Cobro por atajo: sólo abre la interfaz. Efectivo en escritorio → captura del importe recibido; si no, el carrito con
// «Cobrar» enfocado. El cobro se confirma siempre a mano.
export const destinoCobro = (carritoVacio: boolean, capturaEfectivo: boolean): 'carrito' | 'captura-efectivo' =>
  !carritoVacio && capturaEfectivo ? 'captura-efectivo' : 'carrito'
