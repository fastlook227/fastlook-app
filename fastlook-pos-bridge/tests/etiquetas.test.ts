import assert from 'node:assert/strict'
import test from 'node:test'
// @ts-expect-error Las pruebas nativas usan la extensión TypeScript explícita.
import { anchoModulo, bytesEtiquetas, digitoControlEAN13, esEAN13Valido, modulosCode128, modulosEAN13, nativoCodigo, validarEtiquetas, valoresCode128 } from '../src/etiquetas.ts'
// @ts-expect-error Las pruebas nativas usan la extensión TypeScript explícita.
import { validarConfig } from '../src/config.ts'
// @ts-expect-error Las pruebas nativas usan la extensión TypeScript explícita.
import { bytesTicket58 } from '../src/escpos.ts'
// @ts-expect-error Las pruebas nativas usan la extensión TypeScript explícita.
import { validarTicket } from '../src/validation.ts'

const base = { port: 17891, token: '123456789012345678901234', allowedOrigins: ['https://fastlook.example'], printer: { name: 'POS-58', widthMm: 58, charactersPerLine: 32, encoding: 'windows-1252', profile: 'escpos-generic' }, drawer: { enabled: true, pin: 0, pulseOnMs: 100, pulseOffMs: 200 } }
const config = validarConfig(base)
const etiqueta = (valor: string, extra = {}) => ({ nombre: 'BALATA DELANTERA DISCO PARA ITALIKA FT150 CON GANCHO IZQUIERDO MARCA GO', clave: 'REM2214', codigo: { simbologia: 'CODE128', valor }, precio: 60, copias: 1, ...extra })
const cuenta = (b: Buffer, patron: number[]) => { let n = 0; for (let i = 0; i <= b.length - patron.length; i++) if (patron.every((v, j) => b[i + j] === v)) n++; return n }

test('config anterior sigue válida: código como imagen y 384 puntos; valores nuevos validados', () => {
  assert.equal(config.printer.barcodes, 'raster'); assert.equal(config.printer.dotsPerLine, 384)
  assert.equal(validarConfig({ ...base, printer: { ...base.printer, barcodes: 'nativo', dotsPerLine: 576 } }).printer.barcodes, 'nativo')
  assert.throws(() => validarConfig({ ...base, printer: { ...base.printer, barcodes: 'laser' } }), /CONFIG_PRINTER_BARCODES_INVALIDO/)
  assert.throws(() => validarConfig({ ...base, printer: { ...base.printer, dotsPerLine: 100 } }), /CONFIG_DOTSPERLINE_INVALIDA/)
})

test('Code 128: inicio, conjunto C para dígitos, dígito de control y parada; 11 módulos por símbolo', () => {
  assert.deepEqual(valoresCode128('7501234567890').slice(0, 2), [105, 75], 'empieza en C con pares de dígitos')
  const v = valoresCode128('FL-0448')
  assert.equal(v[0], 104); assert.equal(v.at(-1), 106)
  assert.equal(v.at(-2), v.slice(0, -2).reduce((s: number, x: number, k: number) => s + x * Math.max(k, 1), 0) % 103)
  assert.equal(modulosCode128('FL-0448').length, 11 * (v.length - 1) + 13)
  assert.ok(valoresCode128('ABC123456').includes(99), 'cambia a C en una corrida final de dígitos')
  for (const malo of ['', 'BALATA Ñ', 'ACEITE 1L ÁCIDO', 'x'.repeat(41)]) assert.throws(() => valoresCode128(malo), /CODIGO_NO_CODIFICABLE/, malo)
})

test('EAN-13: sólo con dígito de control correcto; 95 módulos', () => {
  assert.equal(digitoControlEAN13('750123456789'), 3); assert.equal(esEAN13Valido('7501234567893'), true); assert.equal(esEAN13Valido('7501234567890'), false)
  assert.equal(modulosEAN13('7501234567893').length, 95); assert.throws(() => modulosEAN13('7501234567890'), /EAN13_INVALIDO/)
})

test('ancho de módulo: cabe en 58 mm con zona silenciosa; un código demasiado largo se rechaza', () => {
  assert.equal(anchoModulo(modulosCode128('REM2214').length, 384), 3)
  assert.ok(anchoModulo(modulosCode128('FAX-12W-AMBL-001').length, 384) >= 1)
  assert.throws(() => anchoModulo(400, 384), /CODIGO_DEMASIADO_LARGO/)
})

test('un trabajo con varias etiquetas y copias: imagen por copia, corte al final, NUNCA abre el cajón', () => {
  const { etiquetas } = validarEtiquetas({ etiquetas: [etiqueta('REM2214', { copias: 3 }), etiqueta('7501234567893', { codigo: { simbologia: 'EAN13', valor: '7501234567893' }, clave: 'FL-0001', precio: null })] })
  const bytes = bytesEtiquetas(etiquetas, config)
  assert.deepEqual([...bytes.subarray(0, 2)], [0x1b, 0x40]); assert.deepEqual([...bytes.subarray(-3)], [0x1d, 0x56, 0x00])
  assert.equal(cuenta(bytes, [0x1d, 0x76, 0x30, 0x00]), 4, '3 copias + 1 etiqueta = 4 códigos')
  assert.equal(cuenta(bytes, [0x1b, 0x70]), 0, 'sin pulso de cajón aunque el cajón esté habilitado')
  assert.equal(cuenta(bytes, [0x1d, 0x56]), 1, 'un solo corte')
  const texto = bytes.toString('latin1')
  assert.equal(texto.split('FAST LOOK').length - 1, 4); assert.match(texto, /CLAVE: FL-0001/); assert.match(texto, /\$60\.00/)
  assert.doesNotMatch(texto, /CLAVE: REM2214/, 'si la clave ES el código, no se repite'); assert.match(texto, /\.\.\./, 'nombre largo abreviado a 2 renglones')
})

test('modo nativo (GS k) opcional: Code 128 con {B y EAN-13 con 12 dígitos', () => {
  assert.deepEqual([...nativoCodigo({ simbologia: 'CODE128', valor: 'K10' }).subarray(-9)], [0x1d, 0x6b, 73, 5, ...Buffer.from('{BK10')])
  assert.deepEqual([...nativoCodigo({ simbologia: 'EAN13', valor: '7501234567893' }).subarray(9, 13)], [0x1d, 0x6b, 67, 12])
  const { etiquetas, modo } = validarEtiquetas({ etiquetas: [etiqueta('K10')], modo: 'nativo' })
  assert.equal(modo, 'nativo'); assert.equal(cuenta(bytesEtiquetas(etiquetas, config, modo), [0x1d, 0x76, 0x30]), 0)
})

test('validación: tamaños, copias, precio, simbología y códigos no codificables', () => {
  for (const [cuerpo, error] of [[{}, /ETIQUETAS_INVALIDAS/], [{ etiquetas: [] }, /ETIQUETAS_INVALIDAS/], [{ etiquetas: [etiqueta('A1', { copias: 0 })] }, /ETIQUETA_COPIAS/],
    [{ etiquetas: [etiqueta('A1', { copias: 60 }), etiqueta('A2', { copias: 50 })] }, /ETIQUETA_COPIAS|ETIQUETAS_DEMASIADAS/], [{ etiquetas: [etiqueta('A1', { precio: 1.234 })] }, /ETIQUETA_PRECIO/],
    [{ etiquetas: [etiqueta('A1', { codigo: { simbologia: 'QR', valor: 'A1' } })] }, /ETIQUETA_INVALIDA/], [{ etiquetas: [etiqueta('ÑANDU-1')] }, /CODIGO_NO_CODIFICABLE/],
    [{ etiquetas: [etiqueta('7501234567890', { codigo: { simbologia: 'EAN13', valor: '7501234567890' } })] }, /EAN13_INVALIDO/], [{ etiquetas: [etiqueta('K10')], modo: 'laser' }, /ETIQUETAS_MODO_INVALIDO/]] as const)
    assert.throws(() => validarEtiquetas(cuerpo), error)
  assert.throws(() => validarEtiquetas({ etiquetas: [etiqueta('A1', { copias: 50 }), etiqueta('A2', { copias: 50 }), etiqueta('A3')] }), /ETIQUETAS_DEMASIADAS/)
})

test('los tickets normales no cambian', () => {
  const ticket = validarTicket({ ticketId: 't1', folio: 'FLV-1', fecha: '2026-12-02', cajero: 'Ana', metodoPago: 'Efectivo', total: 100, efectivoRecibido: 100, cambio: 0, lineas: [{ nombre: 'Aceite', cantidad: 1, precio: 100, subtotal: 100, personalizada: false }] })
  const bytes = bytesTicket58(ticket, config)
  assert.equal(cuenta(bytes, [0x1d, 0x76, 0x30]), 0); assert.equal(cuenta(bytes, [0x1b, 0x70]), 0)
})
