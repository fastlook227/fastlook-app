// FAST LOOK 3D · nombres y códigos automáticos de las ubicaciones importadas de Sweet Home 3D (sin three.js; probado en tests/nombres-ubicaciones.test.ts).
// Sólo PROPONE: KIKEADMIN ve la vista previa y confirma. Nunca toca lo que ya tiene nombre o código puesto a mano.
import type { TipoUbicacion, Ubicacion } from '../types/ubicaciones'
import { esCodigoProvisional, NOMBRE_SIN_ASIGNAR, PATRON_CODIGO_UBICACION, type OpImportacion } from './importadorSh3d'

/** Lo que se necesita de cada objeto del plano (distribucion.json o el .sh3d): posición, giro y medidas en cm. */
export interface ObjetoPlano { id: string; nombre: string; x: number; y: number; elevacion: number; angulo: number; ancho: number; profundo: number; alto: number }
export interface PropuestaNombre {
  id: string; version: number; tipo: TipoUbicacion
  actual: { codigo: string; nombre: string }; propuesto: { codigo: string; nombre: string }
  /** Para agrupar la vista previa: código (propuesto) del mueble, «Independientes» u otro grupo. */
  grupo: string
  /** Lo que guarda la operación «editar» (lo demás queda igual). */
  datos: { padre_id: string | null; instrucciones: string | null; observaciones: string | null; orden: number }
}

const objetoDe = (u: Ubicacion) => { const r = u.referencia_3d as { objeto_id?: unknown } | null; return typeof r?.objeto_id === 'string' ? r.objeto_id : null }
const nombreVisible = (n: string) => n.replace(/^FastLook_/i, '').replace(/_/g, ' ').trim()
const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '')
export const PREFIJO_INDEPENDIENTE = 'IND'

/**
 * Prefijo de código para un mueble sin código: «V1» se queda; si no, la primera palabra (5 letras) más la inicial de las demás.
 * FastLook_Caja_Carton → CAJAC · Estante_3_Niveles → ESTAN3N · Zona_Z → ZONAZ · Torre_Caja → TORREC.
 */
export function prefijoMueble(nombreSh3d: string): string {
  const palabras = sinAcentos(nombreSh3d.replace(/^FastLook_/i, '').split('|')[0]).toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean)
  if (!palabras.length) return 'MUEBLE'
  if (palabras.length === 1 && palabras[0].length <= 6) return palabras[0]
  return (palabras[0].slice(0, 5) + palabras.slice(1).map((p) => p[0]).join('')).slice(0, 12)
}

/** Nombre de una fila: con 2 o 3 filas superior/medio/inferior; con más, la de arriba y la de abajo con nombre y las de en medio por letra. */
export const nombreFila = (fila: number, filas: number) => {
  if (filas === 1) return ''
  if (fila === 0) return 'superior'
  if (fila === filas - 1) return 'inferior'
  return filas === 3 ? 'medio' : `nivel ${String.fromCharCode(65 + fila)}`
}
const letraFila = (fila: number) => fila < 26 ? String.fromCharCode(65 + fila) : `Z${fila - 25}`

/**
 * Filas y columnas de los compartimentos de un mueble vistos desde su frente: filas por altura (de arriba hacia abajo, se juntan
 * las que difieren menos de 8 cm) y columnas de izquierda a derecha. Sin mueble (marco null), en planta sin girar.
 */
export function distribucionCompartimentos(cajas: ObjetoPlano[], marco: Pick<ObjetoPlano, 'x' | 'y' | 'angulo'> | null): Map<string, { fila: number; columna: number; filas: number }> {
  const altura = (c: ObjetoPlano) => c.elevacion + c.alto / 2
  const orden = [...cajas].sort((a, b) => altura(b) - altura(a) || a.id.localeCompare(b.id))
  const filas: ObjetoPlano[][] = []
  for (const c of orden) { const f = filas.at(-1); if (f && altura(f[f.length - 1]) - altura(c) < 8) f.push(c); else filas.push([c]) }
  const a = marco ? -marco.angulo : 0, cos = Math.cos(a), sin = Math.sin(a)
  // Frente del modelo = +y local; quien lo mira desde el frente tiene a su derecha el +x local.
  const lateral = (c: ObjetoPlano) => marco ? (c.x - marco.x) * cos - (c.y - marco.y) * sin : c.x
  const r = new Map<string, { fila: number; columna: number; filas: number }>()
  filas.forEach((f, i) => [...f].sort((p, q) => lateral(p) - lateral(q) || p.id.localeCompare(q.id)).forEach((c, j) => r.set(c.id, { fila: i, columna: j + 1, filas: filas.length })))
  return r
}

// Orden de planta (de arriba hacia abajo del plano y de izquierda a derecha): muebles por cm; ubicaciones sueltas por franjas de 10 cm.
const plantaMueble = (a: ObjetoPlano, b: ObjetoPlano) => Math.round(a.y) - Math.round(b.y) || Math.round(a.x) - Math.round(b.x)
const plantaSuelta = (a: ObjetoPlano, b: ObjetoPlano) => Math.round(a.y / 10) - Math.round(b.y / 10) || a.x - b.x

/**
 * Propuestas para lo importado con nombre/código provisional (C-…/M-…, «Compartimento sin nombre» o el nombre del modelo).
 * - Mueble con código provisional → prefijo legible (numerado si hay varios iguales).
 * - Compartimento en un mueble → <código del mueble>-<fila><columna>: «V1-A1 · Compartimento superior 1».
 * - Ubicación independiente (sin mueble) → IND-001 · «Ubicación independiente 1».
 * Códigos únicos contra TODAS las ubicaciones (activas o no) y entre sí. Sólo cambia el código si es provisional y el nombre si
 * sigue siendo el automático: lo editado a mano se respeta. Repetirlo después de aplicar no propone nada.
 */
export function proponerNombres(ubicaciones: Ubicacion[], objetos: ObjetoPlano[]): PropuestaNombre[] {
  const porObjeto = new Map(objetos.map((o) => [o.id, o]))
  const porId = new Map(ubicaciones.map((u) => [u.id, u]))
  const usados = new Set(ubicaciones.map((u) => u.codigo))
  const libre = (base: string) => {
    const b = base.slice(0, 30)
    if (!usados.has(b) && PATRON_CODIGO_UBICACION.test(b)) { usados.add(b); return b }
    for (let n = 2; ; n++) { const c = `${b.slice(0, 30 - String(n).length - 1)}-${n}`; if (!usados.has(c)) { usados.add(c); return c } }
  }
  const propuestas: PropuestaNombre[] = []
  const proponer = (u: Ubicacion, codigo: string, nombre: string, grupo: string) => {
    if (codigo === u.codigo && nombre === u.nombre) return
    propuestas.push({ id: u.id, version: u.version, tipo: u.tipo, actual: { codigo: u.codigo, nombre: u.nombre }, propuesto: { codigo, nombre: nombre.slice(0, 120) }, grupo,
      datos: { padre_id: u.padre_id, instrucciones: u.instrucciones, observaciones: u.observaciones, orden: u.orden } })
  }
  const activas = ubicaciones.filter((u) => u.activa && objetoDe(u) && porObjeto.has(objetoDe(u)!))

  // 1. Muebles: el código final de cada uno (propuesto o el que ya tiene) sirve de prefijo a sus compartimentos.
  const codigoFinal = new Map<string, string>()
  const muebles = activas.filter((u) => u.tipo !== 'COMPARTIMENTO').sort((a, b) => plantaMueble(porObjeto.get(objetoDe(a)!)!, porObjeto.get(objetoDe(b)!)!) || a.id.localeCompare(b.id))
  const porPrefijo = new Map<string, Ubicacion[]>()
  for (const u of muebles) {
    if (!esCodigoProvisional(u.codigo)) { codigoFinal.set(u.id, u.codigo); continue }
    const p = prefijoMueble(porObjeto.get(objetoDe(u)!)!.nombre)
    porPrefijo.set(p, [...(porPrefijo.get(p) ?? []), u])
  }
  for (const [prefijo, lista] of porPrefijo) lista.forEach((u, i) => {
    const o = porObjeto.get(objetoDe(u)!)!
    const codigo = libre(lista.length === 1 ? prefijo : `${prefijo}-${i + 1}`)
    codigoFinal.set(u.id, codigo)
    const automatico = u.nombre === nombreVisible(o.nombre) || u.nombre === u.codigo
    proponer(u, codigo, automatico ? (lista.length === 1 ? nombreVisible(o.nombre) : `${nombreVisible(o.nombre)} ${i + 1}`) : u.nombre, codigo)
  })

  // 2. Compartimentos, por contenedor. Se ordenan TODOS (también los ya nombrados) para que V1-A3 sea siempre el tercero de arriba.
  const grupos = new Map<string | null, Ubicacion[]>()
  for (const u of activas.filter((x) => x.tipo === 'COMPARTIMENTO')) grupos.set(u.padre_id, [...(grupos.get(u.padre_id) ?? []), u])
  const independientes = grupos.get(null) ?? []
  grupos.delete(null)
  for (const [padreId, lista] of grupos) {
    const padre = porId.get(padreId!)
    const marco = padre && objetoDe(padre) ? porObjeto.get(objetoDe(padre)!) ?? null : null
    const prefijo = codigoFinal.get(padreId!) ?? padre?.codigo ?? 'UBI'
    const lugar = distribucionCompartimentos(lista.map((u) => porObjeto.get(objetoDe(u)!)!), marco)
    for (const u of [...lista].sort((a, b) => { const la = lugar.get(objetoDe(a)!)!, lb = lugar.get(objetoDe(b)!)!; return la.fila - lb.fila || la.columna - lb.columna })) {
      const l = lugar.get(objetoDe(u)!)!, fila = nombreFila(l.fila, l.filas)
      const codigo = esCodigoProvisional(u.codigo) ? libre(`${prefijo}-${letraFila(l.fila)}${l.columna}`) : u.codigo
      proponer(u, codigo, u.nombre === NOMBRE_SIN_ASIGNAR ? `Compartimento ${fila ? `${fila} ` : ''}${l.columna}` : u.nombre, prefijo)
    }
  }

  // 3. Independientes: IND-001, IND-002… en orden de planta (de arriba hacia abajo y de izquierda a derecha). Los números ya usados se saltan.
  const enPlanta = [...independientes].sort((a, b) => plantaSuelta(porObjeto.get(objetoDe(a)!)!, porObjeto.get(objetoDe(b)!)!) || a.id.localeCompare(b.id))
  let n = 0
  for (const u of enPlanta) {
    if (!esCodigoProvisional(u.codigo)) continue
    let codigo: string
    do { n++; codigo = `${PREFIJO_INDEPENDIENTE}-${String(n).padStart(3, '0')}` } while (usados.has(codigo))
    usados.add(codigo)
    proponer(u, codigo, u.nombre === NOMBRE_SIN_ASIGNAR ? `Ubicación independiente ${n}` : u.nombre, 'Independientes')
  }
  return propuestas
}

/** Un paso del recorrido de «Asignar productos»: un compartimento con vínculo válido al modelo 3D. */
export interface PasoRecorrido { ubicacion: Ubicacion; objetoId: string; muebleId: string | null; fila: number; filas: number; columna: number }

/**
 * Recorrido físico de los compartimentos activos (nunca el orden de creación en Supabase): mueble por mueble en orden de planta,
 * dentro de cada uno de arriba hacia abajo y de izquierda a derecha visto desde su frente (igual que los códigos V1-A1…),
 * y al final las ubicaciones independientes. Lo que no tiene objeto en el modelo publicado queda en sinVinculo (no se recorre).
 */
export function recorridoCompartimentos(ubicaciones: Ubicacion[], objetos: ObjetoPlano[]): { pasos: PasoRecorrido[]; sinVinculo: Ubicacion[] } {
  const porObjeto = new Map(objetos.map((o) => [o.id, o]))
  const porId = new Map(ubicaciones.map((u) => [u.id, u]))
  const compartimentos = ubicaciones.filter((u) => u.activa && u.tipo === 'COMPARTIMENTO')
  const sinVinculo = compartimentos.filter((u) => !porObjeto.has(objetoDe(u) ?? ''))
  const grupos = new Map<string | null, Ubicacion[]>()
  for (const u of compartimentos) if (porObjeto.has(objetoDe(u) ?? '')) grupos.set(u.padre_id, [...(grupos.get(u.padre_id) ?? []), u])
  const marcoDe = (padreId: string | null) => { const p = padreId ? porId.get(padreId) : undefined; return p && objetoDe(p) ? porObjeto.get(objetoDe(p)!) ?? null : null }
  // Un mueble sin objeto en el plano va después de los que sí lo tienen (por código); las independientes, siempre al final.
  const muebles = [...grupos.keys()].filter((k): k is string => k !== null).sort((a, b) => {
    const ma = marcoDe(a), mb = marcoDe(b)
    return (ma && mb ? plantaMueble(ma, mb) : Number(!ma) - Number(!mb)) || (porId.get(a)?.codigo ?? '').localeCompare(porId.get(b)?.codigo ?? '') || a.localeCompare(b)
  })
  const pasos: PasoRecorrido[] = []
  for (const padreId of muebles) {
    const lista = grupos.get(padreId)!
    const lugar = distribucionCompartimentos(lista.map((u) => porObjeto.get(objetoDe(u)!)!), marcoDe(padreId))
    lista.map((u) => ({ u, l: lugar.get(objetoDe(u)!)! })).sort((a, b) => a.l.fila - b.l.fila || a.l.columna - b.l.columna)
      .forEach(({ u, l }) => pasos.push({ ubicacion: u, objetoId: objetoDe(u)!, muebleId: padreId, ...l }))
  }
  const independientes = [...(grupos.get(null) ?? [])]
  independientes.sort((a, b) => plantaSuelta(porObjeto.get(objetoDe(a)!)!, porObjeto.get(objetoDe(b)!)!) || a.id.localeCompare(b.id))
    .forEach((u, i) => pasos.push({ ubicacion: u, objetoId: objetoDe(u)!, muebleId: null, fila: 0, filas: 1, columna: i + 1 }))
  return { pasos, sinVinculo }
}

/** ¿Quedan ubicaciones importadas con código provisional? (para ofrecer «Organizar nombres automáticamente»). */
export const cuentaProvisionales = (ubicaciones: Ubicacion[]) => ubicaciones.filter((u) => u.activa && esCodigoProvisional(u.codigo)).length

/**
 * Las propuestas elegidas como operaciones «editar» del importador: cada una lleva la versión que se vio en la vista previa
 * (si alguien la cambió mientras tanto, la base responde VERSION_DESACTUALIZADA y no se pisa). No toca productos ni el vínculo 3D.
 */
export const operacionesNombres = (propuestas: PropuestaNombre[]): OpImportacion[] => propuestas.map((p) => ({
  op: 'editar', id: p.id, version: p.version,
  datos: { codigo: p.propuesto.codigo, nombre: p.propuesto.nombre, tipo: p.tipo, padre: p.datos.padre_id ? { id: p.datos.padre_id } : null, instrucciones: p.datos.instrucciones, observaciones: p.datos.observaciones, orden: p.datos.orden },
}))
