// Lectura de los códigos que imprimirá la térmica: decodifica con ZXing (el motor del escáner de FAST LOOK) las imágenes
// EXACTAS del trabajo ESC/POS (bloques GS v 0), con claves reales de CEDIS, REMO y AQUILA. Simula la impresión ideal;
// la prueba física con papel y lector sigue siendo necesaria (calor, contraste, ancho real de punto).
import assert from 'node:assert/strict'
import test from 'node:test'
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { bytesEtiquetas } from '../fastlook-pos-bridge/src/etiquetas.ts'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { validarConfig } from '../fastlook-pos-bridge/src/config.ts'
// @ts-expect-error Node ejecuta TypeScript nativo con extensión explícita.
import { elegirCodigoEtiqueta } from '../utils/etiquetasTermicas.ts'

const config = validarConfig({ port: 17891, token: '123456789012345678901234', allowedOrigins: ['https://fastlook.example'], printer: { name: 'POS-58', widthMm: 58, charactersPerLine: 32, encoding: 'windows-1252', profile: 'escpos-generic' }, drawer: { enabled: false, pin: 0, pulseOnMs: 100, pulseOffMs: 200 } })

/** Extrae cada imagen GS v 0 del trabajo y la devuelve como mapa de luminancia (con margen blanco alrededor). */
function imagenes(bytes: Buffer) {
  const salida: Array<{ ancho: number; alto: number; luz: Uint8ClampedArray }> = []
  for (let i = 0; i + 8 < bytes.length; i++) {
    if (bytes[i] !== 0x1d || bytes[i + 1] !== 0x76 || bytes[i + 2] !== 0x30) continue
    const bytesFila = bytes[i + 4] | (bytes[i + 5] << 8), filas = bytes[i + 6] | (bytes[i + 7] << 8), datos = bytes.subarray(i + 8, i + 8 + bytesFila * filas)
    const margen = 20, ancho = bytesFila * 8 + 2 * margen, alto = filas + 2 * margen, luz = new Uint8ClampedArray(ancho * alto).fill(255)
    for (let y = 0; y < filas; y++) for (let x = 0; x < bytesFila * 8; x++) if (datos[y * bytesFila + (x >> 3)] & (0x80 >> (x & 7))) luz[(y + margen) * ancho + x + margen] = 0
    salida.push({ ancho, alto, luz }); i += 8 + datos.length - 1
  }
  return salida
}
const leer = ({ ancho, alto, luz }: { ancho: number; alto: number; luz: Uint8ClampedArray }) => {
  const lector = new MultiFormatReader()
  lector.setHints(new Map<DecodeHintType, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.EAN_13]], [DecodeHintType.TRY_HARDER, true]]))
  const r = lector.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luz, ancho, alto))))
  return { texto: r.getText(), formato: BarcodeFormat[r.getBarcodeFormat()] }
}
const imprimirYLeer = (producto: { codigo: string; codigo_barras?: string | null }) => {
  const elegido = elegirCodigoEtiqueta(producto)
  assert.ok(elegido.ok, `${producto.codigo}: ${!elegido.ok && elegido.motivo}`)
  const [img] = imagenes(bytesEtiquetas([{ nombre: 'PRUEBA', clave: producto.codigo, codigo: elegido.codigo, precio: null, copias: 1 }], config))
  return { ...leer(img), elegido: elegido.codigo }
}

const CLAVES = {
  CEDIS: ['6104-1008', 'CADTCORPAM-11', 'YAMALUBE 4T', 'LLN-CORP44-1', 'F1401AB13', 'CAS-7101-6491B', '261-FA196HH', 'E0304KC01'],
  REMO: ['REM2214', 'K10', 'REM1638', 'REM100'],
  AQUILA: ['FAX-12W-AMBL-001', 'BLT-CTY-001F', '12N6.5L-BS', 'Z-100425-XL', 'APC-Y20-2X', 'FCAZ-12W-AMBL-001'],
  FASTLOOK: ['FL-0001', 'FL-0448'],
}

for (const [origen, claves] of Object.entries(CLAVES)) {
  test(`${origen}: la clave impresa en Code 128 se lee exactamente igual`, () => {
    for (const clave of claves) {
      const r = imprimirYLeer({ codigo: clave, codigo_barras: null })
      assert.deepEqual([r.formato, r.texto], ['CODE_128', clave], clave)
    }
  })
}

test('código de barras guardado: EAN-13 válido se imprime y lee como EAN-13; otro valor, tal cual en Code 128', () => {
  assert.deepEqual(Object.values(imprimirYLeer({ codigo: 'FL-0001', codigo_barras: '7501234567893' })).slice(0, 2), ['7501234567893', 'EAN_13'])
  assert.deepEqual(Object.values(imprimirYLeer({ codigo: 'FL-0002', codigo_barras: '7501234567890' })).slice(0, 2), ['7501234567890', 'CODE_128'], 'EAN con control inválido: no se «corrige», se imprime exacto')
  assert.deepEqual(Object.values(imprimirYLeer({ codigo: 'FL-0003', codigo_barras: '2000000000015' })).slice(0, 2), ['2000000000015', 'EAN_13'])
  assert.deepEqual(Object.values(imprimirYLeer({ codigo: 'FL-0004', codigo_barras: 'FL0004-BARRAS' })).slice(0, 2), ['FL0004-BARRAS', 'CODE_128'])
})

test('varias etiquetas en un trabajo: cada imagen se lee y en orden', () => {
  const productos = [{ codigo: 'REM2214' }, { codigo: 'FAX-12W-AMBL-001' }, { codigo: '6104-1008' }]
  const etiquetas = productos.map((p) => { const e = elegirCodigoEtiqueta(p); assert.ok(e.ok); return { nombre: 'X', clave: p.codigo, codigo: e.codigo, precio: 10, copias: 2 } })
  assert.deepEqual(imagenes(bytesEtiquetas(etiquetas, config)).map((img) => leer(img).texto), ['REM2214', 'REM2214', 'FAX-12W-AMBL-001', 'FAX-12W-AMBL-001', '6104-1008', '6104-1008'])
})
