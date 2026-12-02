// Claves leídas de una fotografía (código de barras y/o texto OCR) y su cruce con códigos reales. Sin red ni DOM: probado en Node.
// Los valores originales se conservan para mostrarlos; la comparación usa la clave comparable (igual que
// public._clave_busqueda_catalogo en fastlook_buscador_universal.sql).

export type OrigenClave = 'barcode' | 'ocr' | 'texto'
export interface ClaveDetectada { valor: string; clave: string; origen: OrigenClave }
export type TipoCoincidencia = 'exacta' | 'aproximada'

// Mayúsculas, sin acentos y sólo letras/dígitos: "dfs - 108" = "DFS108".
export const claveComparable = (valor: unknown) => String(valor ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
// Confusiones típicas del OCR: O/0 e I/L/1. Sólo sirve para SUGERIR, nunca para afirmar una coincidencia exacta.
export const claveCanonica = (valor: unknown) => claveComparable(valor).replace(/O/g, '0').replace(/[IL]/g, '1')

const MAX_CLAVES = 12
const PRECIO = /^\$?\d{1,6}[.,]\d{2}$/
const limpiarExtremos = (token: string) => token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')

// Parece clave de producto: 3–30 caracteres útiles, con algún dígito, y con letras o al menos 5 dígitos (barras impresas).
export const pareceClave = (valor: string) => {
  const k = claveComparable(valor)
  return k.length >= 3 && k.length <= 30 && /\d/.test(k) && (/[A-Z]/.test(k) || k.length >= 5) && !PRECIO.test(valor.trim())
}

/** Claves candidatas de una foto: barras primero, luego claves del texto (incluye "DFS 108" partido en dos), luego hasta 2
 *  renglones de texto para buscar por nombre. Sin duplicados (por clave comparable) y como máximo 12. */
export function extraerClaves(textoOcr: string, codigosBarras: readonly string[] = []): ClaveDetectada[] {
  const salida: ClaveDetectada[] = [], vistas = new Set<string>()
  const agregar = (valor: string, origen: OrigenClave) => {
    const limpio = valor.trim().replace(/\s+/g, ' '), clave = claveComparable(limpio)
    if (!clave || vistas.has(clave) || salida.length >= MAX_CLAVES) return
    vistas.add(clave); salida.push({ valor: limpio, clave, origen })
  }
  for (const codigo of codigosBarras) if (claveComparable(codigo).length >= 3) agregar(codigo, 'barcode')
  const renglones = String(textoOcr ?? '').split(/\r?\n/).map((r) => r.trim()).filter(Boolean)
  for (const renglon of renglones) {
    const tokens = renglon.split(/\s+/).map(limpiarExtremos).filter(Boolean)
    tokens.forEach((token, i) => {
      if (pareceClave(token)) agregar(token, 'ocr')
      const siguiente = tokens[i + 1]
      // Prefijo de letras + número corto separados ("DFS 108", "K 10"; "DFS - 108" llega como DFS, 108). Un número largo
      // ("REF 7501234567890") ya es una clave por sí solo y no se une.
      if (siguiente && /^[A-Za-z]{1,6}$/.test(token) && /^\d[\dA-Za-z]{0,5}$/.test(siguiente) && pareceClave(`${token}${siguiente}`)) agregar(`${token} ${siguiente}`, 'ocr')
    })
  }
  for (const renglon of renglones) {
    const palabras = renglon.split(/\s+/).filter((p) => /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3,}$/.test(p))
    if (palabras.length >= 2 && salida.filter((c) => c.origen === 'texto').length < 2) agregar(palabras.slice(0, 5).join(' '), 'texto')
  }
  return salida
}

export interface CodigosProducto { codigo?: string | null; codigo_barras?: string | null }

/** Cómo coincide una clave leída con un artículo: exacta (clave comparable igual al código o al código de barras) o
 *  aproximada (sólo igual confundiendo O/0 e I/L/1). null si no coincide. */
export function tipoCoincidencia(leida: string, articulo: CodigosProducto): TipoCoincidencia | null {
  const k = claveComparable(leida)
  if (k.length < 3) return null
  const reales = [articulo.codigo, articulo.codigo_barras].map(claveComparable).filter((x) => x.length >= 3)
  if (reales.includes(k)) return 'exacta'
  const c = claveCanonica(leida)
  return reales.some((r) => claveCanonica(r) === c) ? 'aproximada' : null
}

/** Artículos que coinciden con alguna clave leída: exactas primero; cada artículo una sola vez (con su mejor coincidencia). */
export function coincidenciasLocales<T extends CodigosProducto & { id: string }>(articulos: readonly T[], claves: readonly ClaveDetectada[]) {
  const mejor = new Map<string, { articulo: T; clave: ClaveDetectada; tipo: TipoCoincidencia }>()
  for (const clave of claves) {
    if (clave.origen === 'texto') continue
    for (const articulo of articulos) {
      const tipo = tipoCoincidencia(clave.valor, articulo)
      const previo = mejor.get(articulo.id)
      if (tipo && (!previo || (previo.tipo === 'aproximada' && tipo === 'exacta'))) mejor.set(articulo.id, { articulo, clave, tipo })
    }
  }
  return [...mejor.values()].sort((a, b) => Number(a.tipo === 'aproximada') - Number(b.tipo === 'aproximada'))
}
