export interface BridgeConfig {
  port: number
  token: string
  allowedOrigins: string[]
  // dotsPerLine: puntos imprimibles por línea (384 en 58 mm a 203 dpi). barcodes: 'raster' (imagen, por defecto) o 'nativo' (GS k).
  printer: { name: string; widthMm: 58; charactersPerLine: number; encoding: 'windows-1252' | 'ascii'; profile: 'escpos-generic'; dotsPerLine: number; barcodes: 'raster' | 'nativo' }
  drawer: { enabled: boolean; pin: 0 | 1; pulseOnMs: number; pulseOffMs: number }
}

export interface TicketBridge {
  ticketId: string
  folio: string
  fecha: string
  cajero: string
  metodoPago: string
  total: number
  efectivoRecibido: number | null
  cambio: number | null
  devuelto?: number
  lineas: Array<{ nombre: string; cantidad: number; precio: number; subtotal: number; personalizada: boolean }>
}
