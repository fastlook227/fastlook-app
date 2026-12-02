// Etiquetas de código de barras para impresora térmica ESC/POS de 58 mm. Sin dependencias ni efectos: sólo construye bytes.
// El código se imprime por defecto como IMAGEN monocromática (GS v 0): funciona en casi todas las impresoras ESC/POS,
// incluidos los clones de 58 mm sin soporte confiable de GS k. El modo «nativo» (GS k) queda como opción por configuración.
// Nunca abre el cajón (no hay ESC p aquí) ni inventa códigos: imprime exactamente el valor recibido.
import type { BridgeConfig } from './types.js'

export type Simbologia = 'CODE128' | 'EAN13'
export interface Etiqueta { nombre: string; clave: string; codigo: { simbologia: Simbologia; valor: string }; precio: number | null; copias: number }

const ESC = 0x1b, GS = 0x1d, LF = 0x0a

// Code 128: anchos barra/espacio de los 107 símbolos (0–105) y la parada (106, siete elementos).
const PATRONES_128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112').split(' ')
const INICIO_B = 104, INICIO_C = 105, A_C = 99, A_B = 100, PARADA = 106

/** Valores Code 128 (inicio, datos, dígito de control, parada). Conjunto B para texto ASCII imprimible (espacio a ~) y C para
 *  corridas de dígitos (4+ al inicio o al final, 6+ en medio): el código queda más corto y fácil de leer. */
export function valoresCode128(texto: string): number[] {
  if (!texto || texto.length > 40 || !/^[\x20-\x7e]+$/.test(texto)) throw new Error('CODIGO_NO_CODIFICABLE')
  const digitos = (i: number) => { let n = 0; while (i + n < texto.length && /\d/.test(texto[i + n])) n++; return n }
  const inicioC = digitos(0) >= 4 || (texto.length === 2 && digitos(0) === 2)
  const valores = [inicioC ? INICIO_C : INICIO_B]
  let conjunto: 'B' | 'C' = inicioC ? 'C' : 'B', i = 0
  while (i < texto.length) {
    if (conjunto === 'C') {
      if (digitos(i) >= 2) { valores.push(Number(texto.slice(i, i + 2))); i += 2 } else { valores.push(A_B); conjunto = 'B' }
      continue
    }
    const d = digitos(i)
    if (d >= 6 || (d >= 4 && i + d === texto.length)) {
      if (d % 2) { valores.push(texto.charCodeAt(i) - 32); i++ }
      valores.push(A_C); conjunto = 'C'; continue
    }
    valores.push(texto.charCodeAt(i) - 32); i++
  }
  valores.push(valores.reduce((s, v, k) => s + v * Math.max(k, 1), 0) % 103, PARADA)
  return valores
}

const modulosDeAnchos = (anchos: string) => { const m: boolean[] = []; [...anchos].forEach((w, k) => { for (let j = 0; j < Number(w); j++) m.push(k % 2 === 0) }); return m }
export const modulosCode128 = (texto: string) => valoresCode128(texto).flatMap((v) => modulosDeAnchos(PATRONES_128[v]))

export const digitoControlEAN13 = (doce: string) => (10 - ([...doce].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10
export const esEAN13Valido = (valor: string) => /^\d{13}$/.test(valor) && digitoControlEAN13(valor.slice(0, 12)) === Number(valor[12])
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
const PARIDAD = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']
export function modulosEAN13(valor: string) {
  if (!esEAN13Valido(valor)) throw new Error('EAN13_INVALIDO')
  const d = [...valor].map(Number), paridad = PARIDAD[d[0]]
  const bits = '101' + d.slice(1, 7).map((n, i) => (paridad[i] === 'L' ? L : G)[n]).join('') + '01010' + d.slice(7).map((n) => R[n]).join('') + '101'
  return [...bits].map((b) => b === '1')
}

export const modulosEtiqueta = (codigo: Etiqueta['codigo']) => codigo.simbologia === 'EAN13' ? modulosEAN13(codigo.valor) : modulosCode128(codigo.valor)

/** Ancho de módulo en puntos que cabe en la línea con zona silenciosa de 10 módulos por lado (máximo 3 puntos). */
export function anchoModulo(modulos: number, puntosLinea: number) {
  const ancho = Math.min(3, Math.floor(puntosLinea / (modulos + 20)))
  if (ancho < 1) throw new Error('CODIGO_DEMASIADO_LARGO')
  return ancho
}

/** Imagen ESC/POS (GS v 0) del código: barras verticales centradas en la línea completa de la impresora. */
export function rasterCodigo(modulos: readonly boolean[], puntosLinea: number, alto = 80) {
  const modulo = anchoModulo(modulos.length, puntosLinea), bytesFila = Math.ceil(puntosLinea / 8)
  const fila = new Uint8Array(bytesFila), inicio = Math.floor((puntosLinea - modulos.length * modulo) / 2)
  modulos.forEach((barra, i) => { if (!barra) return; for (let p = 0; p < modulo; p++) { const x = inicio + i * modulo + p; fila[x >> 3] |= 0x80 >> (x & 7) } })
  const datos = Buffer.alloc(bytesFila * alto)
  for (let y = 0; y < alto; y++) datos.set(fila, y * bytesFila)
  return Buffer.concat([Buffer.from([GS, 0x76, 0x30, 0x00, bytesFila & 0xff, bytesFila >> 8, alto & 0xff, alto >> 8]), datos])
}

/** Código nativo (GS k): la impresora dibuja el símbolo. Code 128 en conjunto B ({B); EAN-13 con 12 dígitos (la impresora pone el control). */
export function nativoCodigo(codigo: Etiqueta['codigo']) {
  const ajustes = [GS, 0x68, 80, GS, 0x77, 2, GS, 0x48, 0x00]  // alto 80, módulo 2, sin texto (lo imprimimos aparte)
  if (codigo.simbologia === 'EAN13') { modulosEAN13(codigo.valor); return Buffer.from([...ajustes, GS, 0x6b, 67, 12, ...Buffer.from(codigo.valor.slice(0, 12), 'ascii')]) }
  valoresCode128(codigo.valor)
  const datos = Buffer.from(`{B${codigo.valor}`, 'ascii')
  return Buffer.from([...ajustes, GS, 0x6b, 73, datos.length, ...datos])
}

const texto = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
export function validarEtiquetas(valor: unknown): { etiquetas: Etiqueta[]; modo?: 'raster' | 'nativo' } {
  const cuerpo = valor as { etiquetas?: unknown; modo?: unknown }
  if (!cuerpo || !Array.isArray(cuerpo.etiquetas) || cuerpo.etiquetas.length < 1 || cuerpo.etiquetas.length > 100) throw new Error('ETIQUETAS_INVALIDAS')
  if (cuerpo.modo !== undefined && cuerpo.modo !== 'raster' && cuerpo.modo !== 'nativo') throw new Error('ETIQUETAS_MODO_INVALIDO')
  let copias = 0
  const etiquetas = cuerpo.etiquetas.map((e: unknown) => {
    const x = e as Record<string, unknown>, c = x?.codigo as Record<string, unknown> | undefined
    if (!x || !texto(x.nombre, 200) || !texto(x.clave, 60) || !c || (c.simbologia !== 'CODE128' && c.simbologia !== 'EAN13') || !texto(c.valor, 40)) throw new Error('ETIQUETA_INVALIDA')
    if (x.precio !== null && !(typeof x.precio === 'number' && Number.isFinite(x.precio) && x.precio >= 0 && Math.round(x.precio * 100) === x.precio * 100)) throw new Error('ETIQUETA_PRECIO_INVALIDO')
    if (!Number.isInteger(x.copias) || Number(x.copias) < 1 || Number(x.copias) > 50) throw new Error('ETIQUETA_COPIAS_INVALIDAS')
    copias += Number(x.copias)
    const etiqueta = { nombre: String(x.nombre), clave: String(x.clave), codigo: { simbologia: c.simbologia as Simbologia, valor: String(c.valor) }, precio: x.precio as number | null, copias: Number(x.copias) }
    modulosEtiqueta(etiqueta.codigo)  // valida que sea codificable (lanza CODIGO_NO_CODIFICABLE o EAN13_INVALIDO)
    return etiqueta
  })
  if (copias > 100) throw new Error('ETIQUETAS_DEMASIADAS')
  return { etiquetas, modo: cuerpo.modo as 'raster' | 'nativo' | undefined }
}

const latin1 = (s: string, ascii: boolean) => Buffer.from(ascii ? s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '?') : s.replace(/[^\x20-\xff]/g, '?'), ascii ? 'ascii' : 'latin1')
const lineasNombre = (nombre: string, ancho: number) => {
  const palabras = nombre.trim().replace(/\s+/g, ' ').split(' '), lineas: string[] = []
  let actual = ''
  for (const p of palabras) { const s = actual ? `${actual} ${p}` : p; if (s.length > ancho && actual) { lineas.push(actual); actual = p.slice(0, ancho) } else actual = s.slice(0, ancho) }
  if (actual) lineas.push(actual)
  return lineas.length > 2 ? [lineas[0], `${lineas[1].slice(0, ancho - 3)}...`] : lineas  // nombre abreviado: máximo 2 renglones
}

/** Un solo trabajo de impresión con todas las etiquetas (y sus copias), separadas por una línea punteada y corte al final. */
export function bytesEtiquetas(etiquetas: readonly Etiqueta[], config: BridgeConfig, modo: 'raster' | 'nativo' = config.printer.barcodes) {
  const ancho = config.printer.charactersPerLine, ascii = config.printer.encoding === 'ascii', puntos = config.printer.dotsPerLine
  const partes: Buffer[] = [Buffer.from([ESC, 0x40])]
  for (const e of etiquetas) for (let n = 0; n < e.copias; n++) {
    partes.push(Buffer.from([ESC, 0x61, 1, ESC, 0x45, 1]), latin1('FAST LOOK', true), Buffer.from([ESC, 0x45, 0, LF]))
    for (const l of lineasNombre(e.nombre, ancho)) partes.push(latin1(l, ascii), Buffer.from([LF]))
    partes.push(modo === 'nativo' ? nativoCodigo(e.codigo) : rasterCodigo(modulosEtiqueta(e.codigo), puntos), Buffer.from([LF]))
    partes.push(latin1(e.codigo.valor, true), Buffer.from([LF]))
    if (e.clave.trim() !== e.codigo.valor.trim()) partes.push(latin1(`CLAVE: ${e.clave}`.slice(0, ancho), ascii), Buffer.from([LF]))
    if (e.precio !== null) partes.push(Buffer.from([GS, 0x21, 0x11]), latin1(`$${e.precio.toFixed(2)}`, true), Buffer.from([GS, 0x21, 0x00, LF]))
    partes.push(Buffer.from([ESC, 0x61, 0]), latin1('- '.repeat(Math.floor(ancho / 2)), true), Buffer.from([LF, LF]))
  }
  partes.push(Buffer.from([LF, LF, GS, 0x56, 0x00]))
  return Buffer.concat(partes)
}
