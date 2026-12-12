import { jsPDF } from 'jspdf'
import { agregarImagenContain, cargarImagenPdf } from '@/utils/imagenesPdf'
import { obtenerFechaActualFastLook } from '@/utils/fechas'
import { origenValidoParaEtiquetas, urlEtiquetaUbicacion } from '@/utils/ubicaciones'

export interface EtiquetaUbicacion { id: string; codigo: string; nombre: string; ruta: string }

/** Módulos del QR (true = oscuro). Corrección M: sigue leyéndose con la etiqueta algo rayada o sucia. */
export async function matrizQr(contenido: string): Promise<boolean[][]> {
  const { BarcodeFormat, EncodeHintType, QRCodeWriter } = await import('@zxing/library')
  const m = new QRCodeWriter().encode(contenido, BarcodeFormat.QR_CODE, 0, 0, new Map<never, unknown>([[EncodeHintType.MARGIN as never, 0], [EncodeHintType.ERROR_CORRECTION as never, 'M']]))
  return Array.from({ length: m.getHeight() }, (_, y) => Array.from({ length: m.getWidth() }, (_, x) => m.get(x, y)))
}

const ANCHO = 100, ALTO = 50, COLUMNAS = 2, FILAS = 5

/**
 * Etiquetas al estilo de la M2 (rojo, negro y blanco): izquierda logo, código grande y nombre; derecha panel negro con el QR.
 * El QR lleva la dirección permanente `origen/?ubicacion=<id>`; si el origen no es la dirección pública real no se genera nada.
 */
export async function generarPdfEtiquetasUbicaciones(etiquetas: EtiquetaUbicacion[], origen: string) {
  if (!etiquetas.length) throw new Error('Selecciona al menos una ubicación.')
  if (!origenValidoParaEtiquetas(origen)) throw new Error(`La dirección «${origen}» no es la dirección pública de FAST LOOK (https). Abre FAST LOOK desde su dirección real o configura NEXT_PUBLIC_FASTLOOK_URL.`)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' })
  const anchoPagina = doc.internal.pageSize.getWidth(), altoPagina = doc.internal.pageSize.getHeight()
  const margenX = (anchoPagina - COLUMNAS * ANCHO) / 2, margenY = (altoPagina - FILAS * ALTO) / 2
  const logo = await cargarImagenPdf('/fast-look-logo.png').catch(() => null)
  for (let i = 0; i < etiquetas.length; i++) {
    const e = etiquetas[i], pos = i % (COLUMNAS * FILAS)
    if (i > 0 && pos === 0) doc.addPage('letter', 'portrait')
    const x = margenX + (pos % COLUMNAS) * ANCHO, y = margenY + Math.floor(pos / COLUMNAS) * ALTO
    // Borde de corte
    doc.setDrawColor(150, 150, 150); doc.setLineDashPattern([1.5, 1.2], 0); doc.rect(x, y, ANCHO, ALTO); doc.setLineDashPattern([], 0)
    // Franja roja y lado blanco
    doc.setFillColor(220, 30, 38); doc.rect(x, y, 3, ALTO, 'F')
    if (logo) agregarImagenContain(doc, logo, x + 6, y + 3, 22, 10, 'JPEG')
    doc.setTextColor(20, 20, 20); doc.setFont('helvetica', 'bold')
    doc.setFontSize(e.codigo.length > 6 ? 22 : 30); doc.text(e.codigo, x + 6, y + 27, { maxWidth: 48 })
    doc.setFontSize(8.5); doc.text(doc.splitTextToSize(e.nombre.toUpperCase(), 48).slice(0, 2), x + 6, y + 35)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6); doc.setTextColor(90, 90, 90)
    doc.text(doc.splitTextToSize(e.ruta, 48).slice(0, 1), x + 6, y + ALTO - 4)
    // Panel negro con el QR sobre un recuadro blanco (zona de silencio para el escáner)
    const px = x + 56, ancho = ANCHO - 56
    doc.setFillColor(15, 15, 15); doc.rect(px, y, ancho, ALTO, 'F')
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9)
    doc.text(e.codigo, px + ancho / 2, y + 5.5, { align: 'center', maxWidth: ancho - 4 })
    const qr = await matrizQr(urlEtiquetaUbicacion(origen, e.id))
    const lado = 32, qx = px + (ancho - lado) / 2, qy = y + 8, modulo = (lado - 4) / qr.length
    doc.setFillColor(255, 255, 255); doc.rect(qx, qy, lado, lado, 'F')
    doc.setFillColor(0, 0, 0)
    qr.forEach((fila, fy) => fila.forEach((oscuro, fx) => { if (oscuro) doc.rect(qx + 2 + fx * modulo, qy + 2 + fy * modulo, modulo + 0.01, modulo + 0.01, 'F') }))
    doc.setTextColor(255, 255, 255); doc.setFontSize(6.5)
    doc.text('ESCANEA EN FAST LOOK', px + ancho / 2, y + ALTO - 4, { align: 'center' })
  }
  doc.save(`FAST_LOOK_ETIQUETAS_UBICACIONES_${obtenerFechaActualFastLook()}.pdf`)
}
