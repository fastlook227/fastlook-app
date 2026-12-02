// Etiquetas térmicas: qué código imprimir y el pedido al POS Bridge. Nunca inventa ni cambia códigos guardados.
// Prioridad: codigo_barras guardado (EAN-13 si es un EAN-13 válido; si no, el valor EXACTO en Code 128); si no hay o no se
// puede codificar, la clave única del producto en Code 128. El escáner de venta encuentra ambos (barras o clave exacta).

export type CodigoEtiqueta = { simbologia: 'CODE128' | 'EAN13'; valor: string }
export type EleccionCodigo = { ok: true; codigo: CodigoEtiqueta; origen: 'codigo_barras' | 'clave'; aviso?: string } | { ok: false; motivo: string }
export interface EtiquetaTermica { nombre: string; clave: string; codigo: CodigoEtiqueta; precio: number | null; copias: number }

const IMPRIMIBLE = /^[\x20-\x7e]{1,40}$/  // Code 128 conjunto B: sin acentos ni Ñ
// Más largo que esto, en 58 mm las barras quedan de un solo punto: se avisa (la impresora puede seguir leyéndolo de cerca).
export const LARGO_CODE128_COMODO = 18
export const digitoControlEAN13 = (doce: string) => (10 - ([...doce].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10
export const esEAN13Valido = (valor: string) => /^\d{13}$/.test(valor) && digitoControlEAN13(valor.slice(0, 12)) === Number(valor[12])

export function elegirCodigoEtiqueta(p: { codigo?: string | null; codigo_barras?: string | null }): EleccionCodigo {
  const barras = String(p.codigo_barras ?? '').trim(), clave = String(p.codigo ?? '').trim()
  const largo = (v: string) => v.length > LARGO_CODE128_COMODO ? `Código largo (${v.length} caracteres): pruébalo con el lector.` : undefined
  if (esEAN13Valido(barras)) return { ok: true, codigo: { simbologia: 'EAN13', valor: barras }, origen: 'codigo_barras' }
  if (barras && IMPRIMIBLE.test(barras)) return { ok: true, codigo: { simbologia: 'CODE128', valor: barras }, origen: 'codigo_barras', ...(largo(barras) ? { aviso: largo(barras) } : {}) }
  if (clave && IMPRIMIBLE.test(clave)) {
    const aviso = [barras && 'El código de barras guardado tiene caracteres que no caben en Code 128; se usa la clave.', largo(clave)].filter(Boolean).join(' ')
    return { ok: true, codigo: { simbologia: 'CODE128', valor: clave }, origen: 'clave', ...(aviso ? { aviso } : {}) }
  }
  return { ok: false, motivo: 'Sin código de barras ni clave imprimible (Code 128 no admite acentos ni Ñ).' }
}

/** Etiquetas listas para el Bridge y los productos omitidos con su motivo. Nombre abreviado lo hace el Bridge (2 renglones). */
export function construirEtiquetas(items: ReadonlyArray<{ producto: { codigo?: string | null; codigo_barras?: string | null; nombre: string; precio?: number | null }; copias: number }>, incluirPrecio: boolean) {
  const etiquetas: EtiquetaTermica[] = [], omitidos: Array<{ nombre: string; motivo: string }> = [], avisos: string[] = []
  for (const { producto, copias } of items) {
    const eleccion = elegirCodigoEtiqueta(producto)
    if (!eleccion.ok) { omitidos.push({ nombre: producto.nombre, motivo: eleccion.motivo }); continue }
    if (eleccion.aviso) avisos.push(`${producto.nombre}: ${eleccion.aviso}`)
    const precio = incluirPrecio && Number.isFinite(Number(producto.precio)) && Number(producto.precio) >= 0 ? Math.round(Number(producto.precio) * 100) / 100 : null
    etiquetas.push({ nombre: producto.nombre.slice(0, 200), clave: String(producto.codigo ?? eleccion.codigo.valor).trim().slice(0, 60) || eleccion.codigo.valor, codigo: eleccion.codigo, precio, copias: Math.min(50, Math.max(1, Math.trunc(copias) || 1)) })
  }
  return { etiquetas, omitidos, avisos, totalCopias: etiquetas.reduce((s, e) => s + e.copias, 0) }
}

export const MENSAJES_ETIQUETAS: Record<string, string> = {
  RUTA_NO_ENCONTRADA: 'El POS Bridge de esta computadora no tiene la función de etiquetas: actualízalo a la versión 1.1.',
  CODIGO_DEMASIADO_LARGO: 'Un código es demasiado largo para el ancho de 58 mm.',
  CODIGO_NO_CODIFICABLE: 'Un código tiene caracteres que Code 128 no admite.',
  EAN13_INVALIDO: 'Un código EAN-13 no tiene un dígito de control válido.',
  ETIQUETAS_DEMASIADAS: 'Máximo 100 etiquetas por impresión.',
  TOKEN_INVALIDO: 'El token del POS Bridge no coincide: revísalo en Configuración POS.',
}
