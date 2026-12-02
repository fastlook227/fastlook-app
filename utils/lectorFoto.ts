// Lectura de una fotografía EN EL DISPOSITIVO: códigos de barras (detector nativo del navegador o ZXing) y texto (OCR con
// Tesseract). La imagen sólo vive en memoria: no se sube a ningún servidor ni se guarda. Tesseract descarga una vez su motor
// y el idioma (≈ 4 MB, cacheados por el navegador) cuando se usa por primera vez.
import type { Worker } from 'tesseract.js'

const LADO_MAXIMO = 1600
const OCR_TIEMPO_MAXIMO_MS = 30000
const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'codabar', 'itf', 'qr_code', 'data_matrix']
type Detector = { detect: (fuente: ImageBitmapSource) => Promise<Array<{ rawValue: string }>> }
type ConstructorDetector = { new (opciones?: { formats?: string[] }): Detector; getSupportedFormats: () => Promise<string[]> }

export async function imagenACanvas(archivo: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(archivo)
  const escala = Math.min(1, LADO_MAXIMO / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * escala); canvas.height = Math.round(bitmap.height * escala)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

// Varios códigos con el detector nativo (Chrome/Android, Safari reciente); uno con ZXing en los demás navegadores.
export async function leerCodigosBarras(canvas: HTMLCanvasElement): Promise<string[]> {
  const Nativo = (window as unknown as { BarcodeDetector?: ConstructorDetector }).BarcodeDetector
  if (Nativo) {
    const soportados = await Nativo.getSupportedFormats().catch(() => [] as string[])
    const usar = FORMATOS.filter((f) => soportados.includes(f))
    if (usar.length) {
      const leidos = await new Nativo({ formats: usar }).detect(canvas).catch(() => [])
      if (leidos.length) return [...new Set(leidos.map((c) => c.rawValue.trim()).filter(Boolean))]
    }
  }
  const { BrowserMultiFormatReader } = await import('@zxing/browser')
  try { return [new BrowserMultiFormatReader().decodeFromCanvas(canvas).getText().trim()].filter(Boolean) } catch { return [] }  // NotFound: sin código
}

let trabajador: Promise<Worker> | null = null
const obtenerTrabajador = () => trabajador ??= import('tesseract.js').then(({ createWorker }) => createWorker('eng'))

export async function leerTexto(canvas: HTMLCanvasElement): Promise<string> {
  let limite = 0
  try {
    const trabajo = obtenerTrabajador().then((w) => w.recognize(canvas))
    const tiempo = new Promise<never>((_, rechazar) => { limite = window.setTimeout(() => rechazar(new Error('El reconocimiento de texto tardó demasiado.')), OCR_TIEMPO_MAXIMO_MS) })
    return (await Promise.race([trabajo, tiempo])).data.text || ''
  } catch (error) {
    // Sin conexión la primera vez o un trabajo colgado: se cierra el motor y la siguiente foto lo vuelve a crear.
    void trabajador?.then((w) => w.terminate()).catch(() => undefined)
    trabajador = null
    throw error instanceof Error && /tard/.test(error.message) ? error : new Error('No se pudo cargar el lector de texto. Revisa tu conexión e inténtalo de nuevo.')
  } finally { window.clearTimeout(limite) }
}
