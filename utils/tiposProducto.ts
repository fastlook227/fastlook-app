export const TIPOS_PRODUCTO_APROBADOS = [
  'ACCESORIOS', 'ACEITES', 'BALEROS', 'BATERÍAS', 'BOMBAS DE FRENO', 'CÁMARAS',
  'CADENAS', 'CASCOS', 'CHICOTES', 'DIRECCIONALES', 'ELÉCTRICO', 'ESPEJOS',
  'FAROS', 'FRENOS', 'GUANTES', 'HERRAMIENTAS', 'LLANTAS', 'LUCES', 'MANUBRIOS',
  'MOTOPARTES', 'PALANCAS', 'PLÁSTICOS', 'PUÑOS', 'REFACCIONES', 'SLIDERS',
  'SPROCKS', 'TRANSMISIÓN', 'OTROS',
] as const

export const normalizarTipoProducto = (tipo: string) => tipo.trim().replace(/\s+/g, ' ').toLocaleUpperCase('es-MX')

export const claveSemanticaTipoProducto = (tipo: string) => normalizarTipoProducto(tipo)
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')

export const obtenerTiposProducto = (tiposReales: Array<string | null | undefined>) => {
  const porClave = new Map<string, string>()
  TIPOS_PRODUCTO_APROBADOS.forEach((tipo) => porClave.set(claveSemanticaTipoProducto(tipo), tipo))
  tiposReales.forEach((tipo) => {
    const normalizado = normalizarTipoProducto(tipo || '')
    if (!normalizado) return
    const clave = claveSemanticaTipoProducto(normalizado)
    if (!porClave.has(clave)) porClave.set(clave, normalizado)
  })
  return [...puntosDeOrden(porClave.values())]
}

const puntosDeOrden = (valores: Iterable<string>) => [...valores].sort((a, b) => a.localeCompare(b, 'es-MX'))

/**
 * Filtra la lista de tipos por una consulta libre (acento-insensible, mayúsculas-insensible).
 * Siempre conserva al principio el valor `seleccionado` aunque no case con el filtro, para que
 * el usuario no pierda la opción que ya tenía elegida en el `<select>`. Si la consulta está
 * vacía devuelve la lista intacta.
 */
export const filtrarTiposProducto = (tipos: readonly string[], consulta: string, seleccionado?: string | null) => {
  const q = consulta.trim()
  if (!q) return [...tipos]
  const clave = claveSemanticaTipoProducto(q).toLowerCase()
  const coincide = (tipo: string) => claveSemanticaTipoProducto(tipo).toLowerCase().includes(clave)
  const resto = tipos.filter((t) => coincide(t))
  if (seleccionado && !resto.includes(seleccionado) && tipos.includes(seleccionado)) return [seleccionado, ...resto]
  return resto
}
