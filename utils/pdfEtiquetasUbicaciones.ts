import { jsPDF } from 'jspdf'
import { agregarImagenContain, cargarImagenPdf } from '@/utils/imagenesPdf'
import { obtenerFechaActualFastLook } from '@/utils/fechas'
import { origenValidoParaEtiquetas, urlEtiquetaUbicacion } from '@/utils/ubicaciones'

export interface ProductoEnEtiqueta { codigo: string; nombre: string }
export interface EtiquetaUbicacion { id: string; codigo: string; nombre: string; ruta: string; productos?: ProductoEnEtiqueta[] }

/** Módulos del QR (true = oscuro). Corrección M: sigue leyéndose con la etiqueta algo rayada o sucia. */
export async function matrizQr(contenido: string): Promise<boolean[][]> {
  const { BarcodeFormat, EncodeHintType, QRCodeWriter } = await import('@zxing/library')
  const m = new QRCodeWriter().encode(contenido, BarcodeFormat.QR_CODE, 0, 0, new Map<never, unknown>([[EncodeHintType.MARGIN as never, 0], [EncodeHintType.ERROR_CORRECTION as never, 'M']]))
  return Array.from({ length: m.getHeight() }, (_, y) => Array.from({ length: m.getWidth() }, (_, x) => m.get(x, y)))
}

const ANCHO = 100, ALTO = 50, COLUMNAS = 2, FILAS = 5
const ANCHO_PRODUCTOS = 48 // mm disponibles en la columna izquierda para la lista
// Prioridad del dueño: legibilidad sobre cantidad. A 8pt sólo caben dos líneas entre el nombre y la ruta; el resto va al anexo.
const FUENTE_PRODUCTO = 8
const PRODUCTOS_EN_ETIQUETA_MAX = 2

/** Formato visible: «FL-0125 · Tornillo de espejo». */
const lineaProducto = (p: ProductoEnEtiqueta) => `${p.codigo} · ${p.nombre}`

/**
 * Pinta la sección de productos dentro de la etiqueta. Devuelve cuántos productos no cupieron (0 = todo entró).
 * No corta nombres ni códigos: si una línea no cabe por ancho se manda al anexo, nunca con puntos suspensivos.
 * Sin encabezado «PRODUCTOS · N»: a 8pt esa línea extra encimaría el nombre o la ruta. El total se infiere del anexo.
 */
function renderProductosEnEtiqueta(doc: jsPDF, productos: ProductoEnEtiqueta[], x: number, y: number): number {
  if (!productos.length) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(220, 30, 38)
    doc.text('SIN PRODUCTOS REGISTRADOS', x, y)
    return 0
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(FUENTE_PRODUCTO); doc.setTextColor(25, 25, 25)
  let cursorY = y
  let mostrados = 0
  for (const p of productos) {
    if (mostrados >= PRODUCTOS_EN_ETIQUETA_MAX) break
    const linea = lineaProducto(p)
    // Si no cabe en una sola línea, no la cortamos: va al anexo.
    if (doc.getTextWidth(linea) > ANCHO_PRODUCTOS) break
    // Reservar la última línea para «+N más (ver anexo)» si todavía quedan productos sin mostrar.
    const sobrantes = productos.length - mostrados - 1
    if (mostrados === PRODUCTOS_EN_ETIQUETA_MAX - 1 && sobrantes > 0) break
    doc.text(linea, x, cursorY)
    cursorY += 3
    mostrados += 1
  }
  const sobrantes = productos.length - mostrados
  if (sobrantes > 0) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(FUENTE_PRODUCTO); doc.setTextColor(220, 30, 38)
    doc.text(`+${sobrantes} más (ver anexo)`, x, cursorY)
  }
  return sobrantes
}

interface Anexo { codigo: string; nombre: string; productos: ProductoEnEtiqueta[] }

/**
 * Páginas de anexo con la lista completa de los compartimentos cuyos productos no cupieron en la etiqueta.
 * Tipografía legible (9 pt) y agrupación por compartimento; sin páginas vacías.
 */
function renderAnexos(doc: jsPDF, anexos: Anexo[], anchoPagina: number, altoPagina: number) {
  if (!anexos.length) return
  const margen = 18
  let cursorY = margen
  const inicioPagina = () => {
    doc.addPage('letter', 'portrait')
    cursorY = margen
    doc.setFillColor(220, 30, 38); doc.rect(0, 0, anchoPagina, 6, 'F')
    doc.setTextColor(25, 25, 25); doc.setFont('helvetica', 'bold'); doc.setFontSize(12)
    doc.text('FAST LOOK · ANEXO DE PRODUCTOS POR COMPARTIMENTO', margen, cursorY)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90, 90, 90)
    cursorY += 4; doc.text('Lista complementaria: productos vinculados que no cupieron en la tarjeta.', margen, cursorY)
    cursorY += 8
  }
  inicioPagina()
  for (const a of anexos) {
    // Calcular el alto necesario del bloque (encabezado + líneas de producto).
    const altoBloque = 7 + a.productos.length * 4.3
    if (cursorY + altoBloque > altoPagina - margen) inicioPagina()
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(25, 25, 25)
    doc.text(`${a.codigo}  —  ${a.nombre}`, margen, cursorY); cursorY += 5
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60, 60, 60)
    for (const p of a.productos) {
      if (cursorY > altoPagina - margen) { inicioPagina(); doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(25, 25, 25); doc.text(`${a.codigo}  —  ${a.nombre}  (continúa)`, margen, cursorY); cursorY += 5; doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60, 60, 60) }
      doc.text(`•  ${lineaProducto(p)}`, margen + 3, cursorY, { maxWidth: anchoPagina - 2 * margen - 3 })
      cursorY += 4.3
    }
    doc.setTextColor(120, 120, 120); doc.setFontSize(7.5); doc.setFont('helvetica', 'bold')
    doc.text(`TOTAL: ${a.productos.length} PRODUCTOS DIFERENTES`, margen + 3, cursorY); cursorY += 7
  }
}

/**
 * Etiquetas al estilo de la M2 (rojo, negro y blanco): izquierda logo, código grande, nombre y productos; derecha panel negro con el QR.
 * El QR lleva la dirección permanente `origen/?ubicacion=<id>`; si el origen no es la dirección pública real no se genera nada.
 * Si los productos no caben todos en la etiqueta, al final del PDF aparece un anexo con la lista completa.
 */
export async function construirPdfEtiquetasUbicaciones(etiquetas: EtiquetaUbicacion[], origen: string): Promise<jsPDF> {
  if (!etiquetas.length) throw new Error('Selecciona al menos una ubicación.')
  if (!origenValidoParaEtiquetas(origen)) throw new Error(`La dirección «${origen}» no es la dirección pública de FAST LOOK (https). Abre FAST LOOK desde su dirección real o configura NEXT_PUBLIC_FASTLOOK_URL.`)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' })
  const anchoPagina = doc.internal.pageSize.getWidth(), altoPagina = doc.internal.pageSize.getHeight()
  const margenX = (anchoPagina - COLUMNAS * ANCHO) / 2, margenY = (altoPagina - FILAS * ALTO) / 2
  const logo = await cargarImagenPdf('/fast-look-logo.png').catch(() => null)
  const anexos: Anexo[] = []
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
    doc.setFontSize(8.5); doc.text(doc.splitTextToSize(e.nombre.toUpperCase(), 48).slice(0, 1), x + 6, y + 34)
    const sobrantes = renderProductosEnEtiqueta(doc, e.productos || [], x + 6, y + 38)
    if (sobrantes > 0) anexos.push({ codigo: e.codigo, nombre: e.nombre, productos: e.productos || [] })
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6); doc.setTextColor(90, 90, 90)
    // Helvetica estándar no incluye «›»; para esta etiqueta lo sustituimos por «/» (no toca `textoRuta`, que sigue así en la UI).
    doc.text(doc.splitTextToSize(e.ruta.replace(/›/g, '/'), 48).slice(0, 1), x + 6, y + ALTO - 4)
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
  renderAnexos(doc, anexos, anchoPagina, altoPagina)
  return doc
}

export async function generarPdfEtiquetasUbicaciones(etiquetas: EtiquetaUbicacion[], origen: string) {
  const doc = await construirPdfEtiquetasUbicaciones(etiquetas, origen)
  doc.save(`FAST_LOOK_ETIQUETAS_UBICACIONES_${obtenerFechaActualFastLook()}.pdf`)
}
