import 'server-only'

import type { ResultadoBusquedaProducto } from '@/types/asistente'

// FAST LOOK AI V5.1.3 · refinamiento de coincidencias para el asistente administrativo.
//
// Causa raíz del bug "filtros de aceite devuelve FL-0325 (tornillo)": el buscador del POS puntúa un match
// por *proveedor* o *ubicación* casi igual que por *nombre*, y el atajo `busquedaCompacta.includes(valorCompacto)`
// da 0.82 cuando el valor del campo es corto (ej. ubicación "A1", proveedor "AC") y existe como substring en la
// búsqueda. Con el peso 0.84/0.88 de esos campos, un tornillo sin relación con "filtros de aceite" supera el
// umbral 0.45 del asistente.
//
// Este refinador NO toca el buscador compartido (lo usa Venta rápida, Venta normal, Inventario, Lista de precios).
// Lo envuelve y filtra con reglas más duras pensadas para asignación de tareas, donde los falsos positivos son
// inaceptables: la identidad del producto debe demostrarse en el *nombre* (o en el *código* para match exacto),
// nunca sólo en ubicación/proveedor/categoría.

// Stopwords castellanas comunes que no distinguen productos.
const STOPWORDS = new Set(['de', 'del', 'la', 'los', 'las', 'el', 'para', 'con', 'en', 'y', 'o', 'u', 'un', 'una', 'al', 'a', 'por', 'sin', 'sobre'])

// Palabras genéricas que aparecen en muchos nombres pero no identifican al producto por sí solas.
// No son exhaustivas: nuevos productos legítimos pueden incluirlas, pero sólo si además traen un token distintivo.
const GENERICAS = new Set(['pieza', 'piezas', 'accesorio', 'accesorios', 'moto', 'motos', 'universal', 'general', 'generales', 'cualquiera', 'cualquier', 'varios', 'surtido', 'modelo'])

export const normalizarEspanol = (valor: string): string =>
  (valor || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')

const compactar = (valor: string): string => normalizarEspanol(valor).replace(/\s/g, '')

// Mapa reducido de sinónimos de refacciones de motocicleta en español mexicano.
// Pensado como *inclusivo*: buscar "grips" encuentra "puño"; buscar "cubremanos" encuentra "protector".
// Cada clave está ya normalizada (sin acento, en singular, minúsculas); el valor es el conjunto de formas
// equivalentes que deben buscarse en el nombre del producto.
// Importante: no acepta compatibilidades mecánicas (ej. "150Z"), sólo nombres léxicos.
export const SINONIMOS: Record<string, string[]> = {
  puno: ['puno', 'grip', 'empunadura'],
  grip: ['grip', 'puno', 'empunadura'],
  empunadura: ['empunadura', 'puno', 'grip'],
  // Clave en forma despluralizada: `singular("cubremanos")` = "cubremano".
  cubremano: ['cubremano', 'protector'],
  protector: ['protector', 'cubremano'],
  faro: ['faro', 'farola'],
  farola: ['farola', 'faro'],
  camara: ['camara', 'tubo', 'neumatico'],
  tubo: ['tubo', 'camara'],
  arnes: ['arnes'],
  cable: ['cable'],
  filtro: ['filtro'],
  aceite: ['aceite'],
  bujia: ['bujia'],
  balata: ['balata', 'pastilla'],
  pastilla: ['pastilla', 'balata'],
  llanta: ['llanta', 'neumatico'],
  manubrio: ['manubrio', 'manillar'],
  manillar: ['manillar', 'manubrio'],
}

const expandirSinonimos = (token: string): string[] => SINONIMOS[token] ?? [token]

// Despluraliza una palabra en español conservando acepciones comunes:
//   "filtros"  → "filtro"   (consonante + s)
//   "aceites"  → "aceite"   (vocal + s con "es": sólo quita la s)
//   "camiones" → "camion"   (consonante + es)
//   "arnes"    → "arnes"    (sin acento, raíz quedaría muy corta → no despluralizar)
//   "motos"    → "moto"
// Reglas conservadoras: evita destrozar palabras cortas o con raíz ambigua.
const singular = (token: string): string => {
  if (token.length <= 3) return token
  if (token.endsWith('es') && token.length >= 5) {
    const antesEs = token[token.length - 3]
    const esVocal = 'aeiou'.includes(antesEs)
    if (esVocal) return token.slice(0, -1) // "aceites" → "aceite"
    if (token.length - 2 > 3) return token.slice(0, -2) // "camiones" → "camion"
    return token // "arnes" se queda igual (raíz "arn" sería demasiado corta)
  }
  if (token.endsWith('s') && !token.endsWith('ss') && token.length - 1 > 3) return token.slice(0, -1)
  return token
}

export const tokensDistintivos = (texto: string): string[] => {
  const normal = normalizarEspanol(texto)
  if (!normal) return []
  return normal
    .split(' ')
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t) && !GENERICAS.has(t))
    .map(singular)
    .filter((t, i, arr) => arr.indexOf(t) === i)
}

// Dado un valor (típicamente el nombre), ¿contiene el token, su plural o un sinónimo verificado?
const nombreContieneToken = (nombreNormalizado: string, token: string): boolean => {
  for (const forma of expandirSinonimos(token)) {
    if (nombreNormalizado.includes(forma)) return true
    if (nombreNormalizado.includes(forma + 's')) return true
    if (nombreNormalizado.includes(forma + 'es')) return true
  }
  return false
}

export interface CandidatoRefinado extends ResultadoBusquedaProducto {
  calidad: 'exacto' | 'confiable' | 'posible'
  preseleccion_segura: boolean
}

export interface ResultadoRefinado {
  confiables: CandidatoRefinado[]
  posibles: CandidatoRefinado[]
}

// Clasifica las coincidencias crudas del buscador compartido en confiables vs posibles, y descarta las que
// no tienen evidencia en el nombre. El único caso que preselecciona es un código exacto inequívoco y único.
export function refinarCoincidencias(
  termino: string,
  crudos: ResultadoBusquedaProducto[],
): ResultadoRefinado {
  const terminoNorm = normalizarEspanol(termino)
  const terminoCompacto = compactar(termino)
  const distintivos = tokensDistintivos(termino)

  const confiables: CandidatoRefinado[] = []
  const posibles: CandidatoRefinado[] = []

  for (const crudo of crudos) {
    const nombreNorm = normalizarEspanol(crudo.producto.nombre)
    const codigoCompacto = compactar(crudo.producto.codigo)

    // 1. Código exacto (barcode o código interno). Siempre confiable y preseleccionable.
    const esCodigoExacto =
      (crudo.puntaje === 1 && /c[oó]digo/i.test(crudo.motivoCoincidencia || '')) ||
      (terminoCompacto.length >= 3 && codigoCompacto === terminoCompacto)
    if (esCodigoExacto) {
      confiables.push({ ...crudo, puntaje: 1, motivoCoincidencia: `Código exacto ${crudo.producto.codigo}`, calidad: 'exacto', preseleccion_segura: true })
      continue
    }

    // 2. Nombre exacto normalizado (sin acentos/mayúsculas). Confiable, pero NO auto-selecciona:
    //    evita comportarse como código cuando dos productos puedan compartir nombre normalizado.
    if (nombreNorm === terminoNorm && terminoNorm.length > 0) {
      confiables.push({ ...crudo, puntaje: 0.98, motivoCoincidencia: 'Nombre exacto', calidad: 'confiable', preseleccion_segura: false })
      continue
    }

    // 3. Sin tokens distintivos en la búsqueda: no podemos juzgar identidad. Descartar (devolvemos [] arriba).
    if (distintivos.length === 0) continue

    // 4. Tokens distintivos en el nombre. Esto es LO ÚNICO que demuestra identidad para el asistente.
    const presentes = distintivos.filter((t) => nombreContieneToken(nombreNorm, t))
    if (presentes.length === 0) continue // descartar: evidencia venía de ubicación/proveedor/categoría

    if (presentes.length === distintivos.length) {
      confiables.push({
        ...crudo,
        puntaje: 0.9,
        motivoCoincidencia: `Coincide con «${distintivos.join(' ')}» en el nombre`,
        calidad: 'confiable',
        preseleccion_segura: false,
      })
    } else {
      posibles.push({
        ...crudo,
        puntaje: 0.65,
        motivoCoincidencia: `Coincide parcialmente (${presentes.join(', ')}) en el nombre`,
        calidad: 'posible',
        preseleccion_segura: false,
      })
    }
  }

  // Orden: puntaje desc, nombre asc.
  const ordenar = (xs: CandidatoRefinado[]) =>
    xs.sort((a, b) => b.puntaje - a.puntaje || a.producto.nombre.localeCompare(b.producto.nombre))
  return { confiables: ordenar(confiables), posibles: ordenar(posibles) }
}
