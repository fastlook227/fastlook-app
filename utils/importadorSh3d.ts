// FAST LOOK 3D · importador de ubicaciones desde Sweet Home 3D. Sin DOM ni dependencias: corre en el navegador y en Node (pruebas).
// Sweet Home 3D es la fuente de la estructura física: cada objeto llamado «CODIGO | DESCRIPCION» es una ubicación.
// El análisis no escribe nada; `planificarImportacion` sólo propone cambios y `ejecutarImportacion` aplica los que KIKEADMIN confirme
// con las mismas funciones de la base de datos que ya exigen KIKEADMIN (guardar, vincular al 3D y asignar).
import type { Producto } from '@/types'
import type { AsignacionUbicacion, RolUbicacion, TipoUbicacion, Ubicacion } from '@/types/ubicaciones'
import { contieneVolumen } from './mapa3d'

// ---------- lectura del .sh3d ----------

/** Extrae un archivo de un ZIP (un .sh3d lo es). Sólo métodos 0 (guardado) y 8 (deflate), como escribe Sweet Home 3D. */
export async function leerArchivoZip(datos: Uint8Array, nombre: string): Promise<Uint8Array | null> {
  const v = new DataView(datos.buffer, datos.byteOffset, datos.byteLength)
  let fin = -1
  for (let i = datos.length - 22; i >= Math.max(0, datos.length - 65_557); i--) if (v.getUint32(i, true) === 0x06054b50) { fin = i; break }
  if (fin < 0) throw new Error('El archivo no es un .sh3d válido (no es un ZIP).')
  const total = v.getUint16(fin + 10, true)
  let p = v.getUint32(fin + 16, true)
  for (let k = 0; k < total; k++) {
    if (p + 46 > datos.length || v.getUint32(p, true) !== 0x02014b50) throw new Error('El .sh3d está dañado (directorio ZIP inválido).')
    const metodo = v.getUint16(p + 10, true), comprimido = v.getUint32(p + 20, true)
    const largoNombre = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), comentario = v.getUint16(p + 32, true), local = v.getUint32(p + 42, true)
    if (new TextDecoder().decode(datos.subarray(p + 46, p + 46 + largoNombre)) === nombre) {
      const inicio = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true)
      const bruto = datos.slice(inicio, inicio + comprimido)
      if (metodo === 0) return bruto
      if (metodo !== 8) throw new Error(`${nombre} usa una compresión no soportada (${metodo}).`)
      return new Uint8Array(await new Response(new Blob([bruto]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
    }
    p += 46 + largoNombre + extra + comentario
  }
  return null
}

export interface ObjetoSh3d {
  id: string
  etiqueta: 'pieceOfFurniture' | 'doorOrWindow' | 'furnitureGroup'
  nombre: string
  /** Campo «Descripción» del diálogo Modificar muebles (Sweet Home 3D 7.x); opcional. */
  descripcion: string | null
  visible: boolean
  x: number; y: number; elevacion: number; angulo: number; ancho: number; profundo: number; alto: number
  /** Grupo de Sweet Home 3D que lo contiene (id), si lo hay. */
  grupo: string | null
  nivel: string | null
}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decodificar = (t: string) => t.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTIDADES[e] ?? m)
const ETIQUETA = /<(\/?)([A-Za-z][\w.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g
const ATRIBUTO = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
const MUEBLES = new Set(['pieceOfFurniture', 'doorOrWindow', 'furnitureGroup'])

/** Lee los muebles, puertas y grupos de Home.xml conservando su id, nombre, descripción, visibilidad, medidas y grupo. */
export function analizarHomeXml(xml: string): ObjetoSh3d[] {
  if (!/<home[\s>]/.test(xml)) throw new Error('Home.xml no tiene el elemento <home>.')
  const objetos: ObjetoSh3d[] = []
  const pila: { etiqueta: string; id: string | null }[] = []
  for (const m of xml.matchAll(ETIQUETA)) {
    const [, cierre, etiqueta, crudo, solo] = m
    if (cierre) { while (pila.length && pila.pop()!.etiqueta !== etiqueta) { /* cierra hasta su apertura */ } continue }
    if (MUEBLES.has(etiqueta)) {
      const a: Record<string, string> = {}
      for (const [, k, v1, v2] of crudo.matchAll(ATRIBUTO)) a[k] = decodificar(v1 ?? v2 ?? '')
      const num = (k: string, d = 0) => a[k] === undefined ? d : Number(a[k])
      const grupo = [...pila].reverse().find((e) => e.etiqueta === 'furnitureGroup')?.id ?? null
      objetos.push({
        id: a.id ?? '', etiqueta: etiqueta as ObjetoSh3d['etiqueta'], nombre: a.name ?? '', descripcion: a.description?.trim() || null, visible: a.visible !== 'false',
        x: num('x'), y: num('y'), elevacion: num('elevation'), angulo: num('angle'), ancho: num('width'), profundo: num('depth'), alto: num('height'), grupo, nivel: a.level ?? null,
      })
      if (!solo) pila.push({ etiqueta, id: a.id ?? null })
    } else if (!solo) pila.push({ etiqueta, id: null })
  }
  return objetos
}

/** Lee un .sh3d completo (bytes) y devuelve sus objetos. */
export async function leerSh3d(datos: Uint8Array): Promise<ObjetoSh3d[]> {
  const xml = await leerArchivoZip(datos, 'Home.xml')
  if (!xml) throw new Error('El .sh3d no trae Home.xml: ábrelo y guárdalo con Sweet Home 3D 5.3 o posterior.')
  return analizarHomeXml(new TextDecoder().decode(xml))
}

// ---------- convención de nombres ----------

/** El mismo patrón que exige la base de datos (ubicaciones.codigo). */
export const PATRON_CODIGO_UBICACION = /^[A-Z0-9][A-Z0-9./_-]{0,29}$/
export const normalizarCodigo = (c: string) => c.trim().toUpperCase().replace(/\s+/g, '')
export type NombreUbicacion = { codigo: string; descripcion: string } | { error: string }

/**
 * «V1-A2 | Filtros de aceite» → { codigo: 'V1-A2', descripcion: 'Filtros de aceite' }.
 * Sin «|» el objeto es sólo geometría (null). Con «|» pero mal escrito devuelve el motivo, para avisar antes de importar.
 */
export function leerNombreUbicacion(nombre: string): NombreUbicacion | null {
  const i = nombre.indexOf('|')
  if (i < 0) return null
  const codigo = normalizarCodigo(nombre.slice(0, i)), descripcion = nombre.slice(i + 1).trim().replace(/\s+/g, ' ')
  if (descripcion.includes('|')) return { error: 'Usa un solo «|»: CODIGO | DESCRIPCION.' }
  if (!PATRON_CODIGO_UBICACION.test(codigo)) return { error: `«${nombre.slice(0, i).trim()}» no es un código válido: letras, números, punto, guion o diagonal (máx. 30), p. ej. V1-A2.` }
  if (!descripcion) return { error: 'Falta la descripción después de «|».' }
  if (descripcion.length > 120) return { error: 'La descripción admite 120 caracteres.' }
  return { codigo, descripcion }
}
/** Cajas que marcan un compartimento físico: todas se llaman igual; se distinguen por su id interno de Sweet Home 3D. */
export const NOMBRE_COMPARTIMENTO = 'FL_COMPARTIMENTO'
export const esCajaCompartimento = (nombre: string) => nombre.trim().toUpperCase() === NOMBRE_COMPARTIMENTO
/** Nombre interno de una caja recién importada: no es un nombre comercial; KIKEADMIN lo cambia después. */
export const NOMBRE_SIN_ASIGNAR = 'Compartimento sin nombre'
const fnv = (t: string) => { let h = 0x811c9dc5; for (const c of t) { h ^= c.codePointAt(0)!; h = Math.imul(h, 0x01000193) >>> 0 } return h.toString(16).toUpperCase().padStart(8, '0') }
/**
 * Código provisional estable (la base exige un código): sale del id interno del objeto, así que el mismo objeto da siempre el mismo código.
 * C- para compartimentos, M- para muebles sin código. Si chocara con otro, se alarga de forma igualmente determinista.
 */
export const codigoProvisional = (objetoId: string, prefijo: 'C' | 'M', largo = false) => `${prefijo}-${fnv(objetoId)}${largo ? fnv(`${objetoId}#`).slice(0, 4) : ''}`
export const esCodigoProvisional = (codigo: string) => /^[CM]-[0-9A-F]{8}([0-9A-F]{4})?$/.test(codigo)

/** V1-A2 → V1; V1-A2-3 → V1-A2; V1 → null. */
export const codigoPadre = (codigo: string) => codigo.lastIndexOf('-') > 0 ? codigo.slice(0, codigo.lastIndexOf('-')) : null

/** Códigos de producto opcionales en la «Descripción» del objeto: una línea «productos: FL-001, FL-002». */
export function productosDeDescripcion(descripcion: string | null): string[] {
  const linea = descripcion?.split(/\r?\n/).find((l) => /^\s*productos?\s*:/i.test(l))
  return linea ? linea.replace(/^\s*productos?\s*:/i, '').split(/[,;]+/).map((c) => c.trim()).filter(Boolean) : []
}

export interface FilaComplemento { ubicacion: string; producto: string; rol: RolUbicacion | null; linea: number }
/** Archivo complementario opcional (CSV): ubicacion,producto[,papel]. Papel: principal, secundaria o almacen. */
export function leerComplemento(texto: string): { filas: FilaComplemento[]; errores: string[] } {
  const filas: FilaComplemento[] = [], errores: string[] = []
  texto.split(/\r?\n/).forEach((l, i) => {
    const c = l.split(/[,;\t]/).map((x) => x.trim().replace(/^"|"$/g, ''))
    if (!l.trim() || (i === 0 && /^ubicaci/i.test(c[0]))) return
    const rol = c[2] ? ({ PRINCIPAL: 'PRINCIPAL', SECUNDARIA: 'SECUNDARIA', ALMACEN: 'ALMACEN', ALMACENAMIENTO: 'ALMACEN' } as const)[c[2].toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '') as 'PRINCIPAL'] : null
    if (!c[0] || !c[1]) errores.push(`Línea ${i + 1}: se espera ubicacion,producto[,papel].`)
    else if (c[2] && !rol) errores.push(`Línea ${i + 1}: papel «${c[2]}» desconocido (principal, secundaria o almacen).`)
    else filas.push({ ubicacion: normalizarCodigo(c[0]), producto: c[1], rol: rol ?? null, linea: i + 1 })
  })
  return { filas, errores }
}

// ---------- plan de importación ----------

export interface UbicacionModelo {
  codigo: string; descripcion: string; tipo: TipoUbicacion; padre: string | null
  objetoId: string; objetoNombre: string; volumen: boolean; productos: string[]
}
export interface CambioPlan {
  clave: string
  tipo: 'crear' | 'editar' | 'vincular' | 'asignar'
  texto: string
  /** Lo que se marca al revisar; renombrar códigos no viene marcado. */
  marcado: boolean
  /** Si depende de otro cambio (p. ej. crear la ubicación superior), su clave. */
  requiere?: string[]
  op: OpImportacion
}
/** Una caja FL_COMPARTIMENTO del modelo y lo que FAST LOOK sabe de ella. */
export interface CompartimentoPlan {
  objetoId: string
  /** Código actual en FAST LOOK o el provisional que recibirá. */
  codigo: string
  medidas: string
  existente: Ubicacion | null
  /** Existe con su código provisional pero sin objeto (una importación anterior se cortó entre crear y vincular): sólo falta vincularla. */
  sinVincular?: boolean
  /** Muebles que la contienen (contiene = true); si ninguno, los más cercanos para elegir a mano. */
  candidatos: { objetoId: string; nombre: string; contiene: boolean }[]
  /** Objeto del mueble superior guardado hoy en FAST LOOK (si lo tiene). */
  muebleGuardado: string | null
  /** Ubicaciones cuya caja desapareció y se parecen a esta (posible cortar/pegar). Nunca se eligen solas. */
  recuperables: { ubicacion: Ubicacion; productos: number; motivo: string }[]
  sugerido: DecisionCompartimento
}
/** mueble: objeto elegido (null = sin mueble; undefined = falta elegir). identidad: ubicación a recuperar (null = nueva; undefined = falta elegir). */
export interface DecisionCompartimento { incluir: boolean; mueble: string | null | undefined; identidad: string | null | undefined }
export interface MueblePlan { nombre: string; destino: DestinoImportacion | null; crear: OpImportacion | null; vincular?: OpImportacion }

export interface CambioVisual { objetoId: string; nombre: string; texto: string }
export interface PlanImportacion {
  ubicaciones: UbicacionModelo[]
  cambios: CambioPlan[]
  sinCambios: { codigo: string; nombre: string }[]
  visuales: CambioVisual[]
  sinIdentificar: { id: string; nombre: string }[]
  malEscritos: { id: string; nombre: string; motivo: string }[]
  duplicados: { codigo: string; objetos: string[] }[]
  conflictos: string[]
  avisos: string[]
  desaparecidas: { codigo: string; nombre: string; motivo: string }[]
  compartimentos: CompartimentoPlan[]
  /** Muebles que contienen alguna caja: su ubicación actual o la que se crearía. */
  muebles: Record<string, MueblePlan>
  productos: {
    exactos: { ubicacion: string; codigo: string; producto: string }[]
    ambiguos: { ubicacion: string; codigo: string; candidatos: string[] }[]
    noEncontrados: { ubicacion: string; codigo: string; sugerencias: string[] }[]
    yaAsociados: { ubicacion: string; codigo: string }[]
  }
}

/** Ubicación de destino: una que ya existe (id) o una que se crea en esta misma importación (ref = su código). */
export type DestinoImportacion = { id: string } | { ref: string }
export type OpImportacion =
  | { op: 'crear'; ref: string; datos: { codigo: string; nombre: string; tipo: TipoUbicacion; padre: DestinoImportacion | null }; objeto: { objeto_id: string; objeto_nombre: string } }
  | { op: 'editar'; id: string; version: number; datos: { codigo: string; nombre: string; tipo: TipoUbicacion; padre: DestinoImportacion | null; instrucciones: string | null; observaciones: string | null; orden: number } }
  | { op: 'vincular'; id: string; objeto: { objeto_id: string; objeto_nombre: string } }
  | { op: 'asignar'; productoId: string; ubicacion: DestinoImportacion; rol: RolUbicacion }

type ProductoPlan = Pick<Producto, 'id' | 'codigo' | 'nombre' | 'archivado'> & { codigo_barras?: string | null }
export interface EntradaPlan {
  objetos: ObjetoSh3d[]
  ubicaciones: Ubicacion[]
  asignaciones: AsignacionUbicacion[]
  productos: ProductoPlan[]
  /** distribucion.json publicada (para separar los cambios visuales); null si no se pudo leer. */
  publicado: { muebles: { id: string; x: number; y: number; elevacion: number; angulo: number; ancho: number; profundo: number; alto: number }[] } | null
  complemento?: FilaComplemento[]
}

const objetoDe = (u: Ubicacion) => {
  const r = u.referencia_3d as { objeto_id?: unknown } | null
  return typeof r?.objeto_id === 'string' ? r.objeto_id : null
}
const nombreVisible = (n: string) => n.replace(/^FastLook_/i, '').replace(/_/g, ' ').trim()

export function planificarImportacion(e: EntradaPlan): PlanImportacion {
  const plan: PlanImportacion = { ubicaciones: [], cambios: [], sinCambios: [], visuales: [], sinIdentificar: [], malEscritos: [], duplicados: [], conflictos: [], avisos: [], desaparecidas: [], compartimentos: [], muebles: {},
    productos: { exactos: [], ambiguos: [], noEncontrados: [], yaAsociados: [] } }
  const porId = new Map(e.objetos.map((o) => [o.id, o]))
  if (e.objetos.some((o) => o.nivel)) plan.avisos.push('El modelo usa niveles: la jerarquía se toma de los códigos y grupos, no del nivel.')

  // 1. Objetos con código válido; los demás quedan como geometría.
  const conCodigo: { o: ObjetoSh3d; codigo: string; descripcion: string }[] = []
  const cajas: ObjetoSh3d[] = []
  for (const o of e.objetos) {
    if (esCajaCompartimento(o.nombre) && o.etiqueta === 'pieceOfFurniture') {
      if (o.id) cajas.push(o)
      else plan.malEscritos.push({ id: '', nombre: o.nombre, motivo: 'La caja no tiene id en Home.xml (guárdala con Sweet Home 3D 6.4 o posterior).' })
      continue
    }
    const n = leerNombreUbicacion(o.nombre)
    if (!n) { if (o.etiqueta !== 'doorOrWindow') plan.sinIdentificar.push({ id: o.id, nombre: o.nombre }); continue }
    if ('error' in n) { plan.malEscritos.push({ id: o.id, nombre: o.nombre, motivo: n.error }); continue }
    if (!o.id) { plan.malEscritos.push({ id: '', nombre: o.nombre, motivo: 'El objeto no tiene id en Home.xml (guárdalo con Sweet Home 3D 6.4 o posterior).' }); continue }
    conCodigo.push({ o, ...n })
  }
  const porCodigo = new Map<string, typeof conCodigo>()
  for (const c of conCodigo) porCodigo.set(c.codigo, [...(porCodigo.get(c.codigo) || []), c])
  for (const [codigo, lista] of porCodigo) if (lista.length > 1) plan.duplicados.push({ codigo, objetos: lista.map((c) => `${c.o.nombre} (${c.o.id})`) })
  const validos = conCodigo.filter((c) => porCodigo.get(c.codigo)!.length === 1)
  const codigoDeGrupo = new Map(validos.filter((c) => c.o.etiqueta === 'furnitureGroup').map((c) => [c.o.id, c.codigo]))
  const existentesPorCodigo = new Map(e.ubicaciones.map((u) => [u.codigo, u]))
  const existentesPorObjeto = new Map<string, Ubicacion>()
  for (const u of e.ubicaciones) { const id = objetoDe(u); if (id) existentesPorObjeto.set(id, u) }
  const enModelo = new Set(validos.map((c) => c.codigo))

  for (const { o, codigo, descripcion } of validos) {
    // Superior: el grupo con código que lo contiene; si no, el prefijo del código (V1-A2 → V1) si existe en el modelo o en FAST LOOK.
    let padre: string | null = null
    for (let g = o.grupo; g && !padre; g = porId.get(g)?.grupo ?? null) padre = codigoDeGrupo.get(g) ?? null
    const prefijo = codigoPadre(codigo)
    if (padre && prefijo && padre !== prefijo) plan.avisos.push(`${codigo} está dentro del grupo ${padre} pero su código sugiere ${prefijo}: se usa el grupo.`)
    if (!padre && prefijo) {
      if (enModelo.has(prefijo) || existentesPorCodigo.has(prefijo)) padre = prefijo
      else plan.avisos.push(`${codigo}: no existe ${prefijo} ni en el modelo ni en FAST LOOK; queda en el nivel superior.`)
    }
    const volumen = !o.visible
    plan.ubicaciones.push({ codigo, descripcion, tipo: volumen || padre ? 'COMPARTIMENTO' : 'MUEBLE', padre, objetoId: o.id, objetoNombre: o.nombre, volumen, productos: productosDeDescripcion(o.descripcion) })
  }

  // 2. Comparar con FAST LOOK: el id del objeto manda (detecta renombres); si no, el código.
  const destinoDe = new Map<string, DestinoImportacion>()
  const claveCrear = (codigo: string) => `crear:${codigo}`
  for (const u of plan.ubicaciones) {
    const porObjeto = existentesPorObjeto.get(u.objetoId), porCod = existentesPorCodigo.get(u.codigo)
    if (porObjeto && porCod && porObjeto.id !== porCod.id) {
      plan.conflictos.push(`${u.codigo}: el objeto «${u.objetoNombre}» está vinculado a ${porObjeto.codigo}, pero ${u.codigo} ya es otra ubicación. Corrige el nombre en Sweet Home 3D o el vínculo en FAST LOOK.`)
      continue
    }
    const actual = porObjeto ?? porCod
    if (!actual) { destinoDe.set(u.codigo, { ref: u.codigo }); continue }
    destinoDe.set(u.codigo, { id: actual.id })
    if (!actual.activa) plan.avisos.push(`${actual.codigo} existe pero está inactiva en FAST LOOK: se actualiza, no se reactiva.`)
  }
  const padreDestino = (codigo: string | null): DestinoImportacion | null => {
    if (!codigo) return null
    return destinoDe.get(codigo) ?? (existentesPorCodigo.get(codigo) ? { id: existentesPorCodigo.get(codigo)!.id } : null)
  }
  const requierePadre = (p: DestinoImportacion | null) => p && 'ref' in p ? [claveCrear(p.ref)] : undefined
  // Padres antes que hijos: menos guiones primero y, a igualdad, los grupos.
  const ordenados = [...plan.ubicaciones].filter((u) => destinoDe.has(u.codigo)).sort((a, b) => (a.codigo.split('-').length - b.codigo.split('-').length) || a.codigo.localeCompare(b.codigo))
  for (const u of ordenados) {
    const destino = destinoDe.get(u.codigo)!, padre = padreDestino(u.padre), objeto = { objeto_id: u.objetoId, objeto_nombre: u.objetoNombre }
    if ('ref' in destino) {
      plan.cambios.push({ clave: claveCrear(u.codigo), tipo: 'crear', marcado: true, requiere: requierePadre(padre),
        texto: `Crear ${u.codigo} · ${u.descripcion}${u.padre ? ` dentro de ${u.padre}` : ''}${u.volumen ? ' (volumen de selección)' : ''}`,
        op: { op: 'crear', ref: u.codigo, datos: { codigo: u.codigo, nombre: u.descripcion, tipo: u.tipo, padre }, objeto } })
      continue
    }
    const actual = e.ubicaciones.find((x) => x.id === destino.id)!
    const padreActual = actual.padre_id ? e.ubicaciones.find((x) => x.id === actual.padre_id)?.codigo ?? null : null
    const renombra = actual.codigo !== u.codigo, cambiaNombre = actual.nombre !== u.descripcion
    // Sin superior en el modelo se respeta la que ya tenga en FAST LOOK (p. ej. dentro del establecimiento).
    const cambiaPadre = !!u.padre && padreActual !== u.padre && !!padre
    if (renombra || cambiaNombre || cambiaPadre) {
      const partes = [renombra && `código ${actual.codigo} → ${u.codigo}`, cambiaNombre && `nombre «${actual.nombre}» → «${u.descripcion}»`, cambiaPadre && `dentro de ${padreActual ?? '—'} → ${u.padre}`].filter(Boolean)
      plan.cambios.push({ clave: `editar:${actual.id}`, tipo: 'editar', marcado: !renombra, requiere: cambiaPadre ? requierePadre(padre) : undefined,
        texto: `Actualizar ${actual.codigo}: ${partes.join(' · ')}${renombra ? ' (renombrar cambia el código impreso en sus etiquetas)' : ''}`,
        op: { op: 'editar', id: actual.id, version: actual.version, datos: { codigo: u.codigo, nombre: u.descripcion, tipo: actual.tipo, padre: cambiaPadre ? padre : actual.padre_id ? { id: actual.padre_id } : null,
          instrucciones: actual.instrucciones, observaciones: actual.observaciones, orden: actual.orden } } })
    }
    if (objetoDe(actual) !== u.objetoId) plan.cambios.push({ clave: `vincular:${actual.id}`, tipo: 'vincular', marcado: true,
      texto: `Vincular ${actual.codigo} al objeto «${u.objetoNombre}» del mapa${objetoDe(actual) ? ' (antes estaba en otro objeto)' : ''}`, op: { op: 'vincular', id: actual.id, objeto } })
    if (!renombra && !cambiaNombre && !cambiaPadre && objetoDe(actual) === u.objetoId) plan.sinCambios.push({ codigo: actual.codigo, nombre: actual.nombre })
  }

  // 3. Ubicaciones de FAST LOOK cuyo objeto ya no está o ya no tiene código: se conservan (nunca se borran solas).
  const objetosConCodigo = new Set([...plan.ubicaciones.map((u) => u.objetoId), ...cajas.map((o) => o.id)])
  for (const u of e.ubicaciones) {
    const id = objetoDe(u)
    if (!u.activa || !id || objetosConCodigo.has(id)) continue
    plan.desaparecidas.push({ codigo: u.codigo, nombre: u.nombre, motivo: porId.has(id) ? 'su objeto ya no tiene código en el modelo' : 'su objeto ya no está en el modelo' })
  }

  // 4. Cambios visuales (geometría): se ven en el mapa sólo al regenerar y publicar el modelo; no tocan la base de datos.
  if (e.publicado) {
    const publicados = new Map(e.publicado.muebles.map((m) => [m.id, m]))
    for (const o of e.objetos) {
      if (o.etiqueta === 'furnitureGroup') continue
      const p = publicados.get(o.id)
      const nombre = leerNombreUbicacion(o.nombre) && !('error' in leerNombreUbicacion(o.nombre)!) ? o.nombre : nombreVisible(o.nombre)
      if (!p) { if (o.visible || objetosConCodigo.has(o.id)) plan.visuales.push({ objetoId: o.id, nombre, texto: o.visible && !esCajaCompartimento(o.nombre) ? 'Objeto nuevo en el modelo' : 'Volumen de selección nuevo' }); continue }
      const d = Math.hypot(o.x - p.x, o.y - p.y), giro = Math.abs(o.angulo - p.angulo), medida = Math.max(Math.abs(o.ancho - p.ancho), Math.abs(o.profundo - p.profundo), Math.abs(o.alto - p.alto), Math.abs(o.elevacion - p.elevacion))
      if (d > 1 || giro > 0.01 || medida > 1) plan.visuales.push({ objetoId: o.id, nombre, texto: [d > 1 && `se movió ${Math.round(d)} cm`, giro > 0.01 && `giró ${Math.round(giro * 180 / Math.PI)}°`, medida > 1 && 'cambió de medidas'].filter(Boolean).join(' · ') })
    }
    const ids = new Set(e.objetos.map((o) => o.id))
    for (const m of e.publicado.muebles) if (!ids.has(m.id)) plan.visuales.push({ objetoId: m.id, nombre: (m as { nombre?: string }).nombre ?? m.id, texto: 'Ya no está en el modelo' })
  } else plan.avisos.push('No se pudo leer el mapa publicado: no se muestran los cambios de posición.')

  // 5. Productos: sólo coincidencias exactas de código (o código de barras) y sin ambigüedad. La categoría nunca asigna productos.
  const activos = e.productos.filter((p) => !p.archivado)
  const tienePrincipal = new Set(e.asignaciones.filter((a) => a.rol === 'PRINCIPAL').map((a) => a.producto_id))
  const asignadas = new Set(e.asignaciones.map((a) => `${a.producto_id}|${a.ubicacion_id}`))
  const pedidos = [
    ...plan.ubicaciones.flatMap((u) => u.productos.map((codigo) => ({ ubicacion: u.codigo, codigo, rol: null as RolUbicacion | null }))),
    ...(e.complemento || []).map((f) => ({ ubicacion: f.ubicacion, codigo: f.producto, rol: f.rol })),
  ]
  const vistos = new Set<string>()
  for (const p of pedidos) {
    const destino = destinoDe.get(p.ubicacion) ?? (existentesPorCodigo.get(p.ubicacion) ? { id: existentesPorCodigo.get(p.ubicacion)!.id } : null)
    if (!destino) { plan.avisos.push(`Producto ${p.codigo}: la ubicación ${p.ubicacion} no está en el modelo ni en FAST LOOK.`); continue }
    const buscado = p.codigo.trim(), normal = buscado.toUpperCase()
    const candidatos = activos.filter((x) => x.codigo?.trim().toUpperCase() === normal || (!!x.codigo_barras && x.codigo_barras.trim() === buscado))
    if (candidatos.length > 1) { plan.productos.ambiguos.push({ ubicacion: p.ubicacion, codigo: buscado, candidatos: candidatos.map((x) => `${x.codigo} · ${x.nombre}`) }); continue }
    if (!candidatos.length) {
      const parecidos = normal.length >= 3 ? activos.filter((x) => x.codigo?.toUpperCase().includes(normal) || (x.codigo && normal.includes(x.codigo.toUpperCase()) && x.codigo.length >= 3)).slice(0, 3) : []
      plan.productos.noEncontrados.push({ ubicacion: p.ubicacion, codigo: buscado, sugerencias: parecidos.map((x) => `${x.codigo} · ${x.nombre}`) })
      continue
    }
    const prod = candidatos[0]
    const clave = `asignar:${prod.id}:${p.ubicacion}`
    if (vistos.has(clave)) continue
    vistos.add(clave)
    if ('id' in destino && asignadas.has(`${prod.id}|${destino.id}`)) { plan.productos.yaAsociados.push({ ubicacion: p.ubicacion, codigo: prod.codigo }); continue }
    const rol: RolUbicacion = p.rol ?? (tienePrincipal.has(prod.id) ? 'SECUNDARIA' : 'PRINCIPAL')
    if (rol === 'PRINCIPAL') tienePrincipal.add(prod.id)
    plan.productos.exactos.push({ ubicacion: p.ubicacion, codigo: prod.codigo, producto: prod.nombre })
    plan.cambios.push({ clave, tipo: 'asignar', marcado: true, requiere: 'ref' in destino ? [claveCrear(destino.ref)] : undefined,
      texto: `Asociar ${prod.codigo} · ${prod.nombre} a ${p.ubicacion} (${rol.toLowerCase()})`, op: { op: 'asignar', productoId: prod.id, ubicacion: destino, rol } })
  }
  planificarCompartimentos(e, plan, cajas, { porId, existentesPorObjeto, destinoDe })
  return plan
}

/** Las cajas FL_COMPARTIMENTO: identidad por id de objeto, mueble por posición, recuperación de identidad sólo propuesta. */
function planificarCompartimentos(e: EntradaPlan, plan: PlanImportacion, cajas: ObjetoSh3d[],
  x: { porId: Map<string, ObjetoSh3d>; existentesPorObjeto: Map<string, Ubicacion>; destinoDe: Map<string, DestinoImportacion> }) {
  if (!cajas.length) return
  const muebles = e.objetos.filter((o) => o.etiqueta === 'pieceOfFurniture' && !esCajaCompartimento(o.nombre) && o.visible)
  const porIdUbicacion = new Map(e.ubicaciones.map((u) => [u.id, u]))
  const usados = new Set([...e.ubicaciones.map((u) => u.codigo), ...plan.ubicaciones.map((u) => u.codigo)])
  const provisional = (objetoId: string, prefijo: 'C' | 'M') => {
    const corto = codigoProvisional(objetoId, prefijo), codigo = usados.has(corto) ? codigoProvisional(objetoId, prefijo, true) : corto
    usados.add(codigo); return codigo
  }
  const textoMedidas = (o: { ancho: number; profundo: number; alto: number; elevacion: number }) => `${Math.round(o.ancho)}×${Math.round(o.profundo)}×${Math.round(o.alto)} cm${o.elevacion ? ` a ${Math.round(o.elevacion)} cm` : ''}`
  const nombreDe = (o: ObjetoSh3d) => { const n = leerNombreUbicacion(o.nombre); return n && !('error' in n) ? `${n.codigo} · ${n.descripcion}` : nombreVisible(o.nombre) }
  const objetoDeUbicacion = (id: string | null) => { const u = id ? porIdUbicacion.get(id) : null; return u ? objetoDe(u) : null }

  const mueblePlan = (o: ObjetoSh3d): MueblePlan => {
    if (plan.muebles[o.id]) return plan.muebles[o.id]
    const vinculada = x.existentesPorObjeto.get(o.id)
    const n = leerNombreUbicacion(o.nombre), codigo = n && !('error' in n) ? n.codigo : null
    let r: MueblePlan
    // Mueble llamado sólo «V1» en Sweet Home 3D y ya existe la ubicación V1 sin objeto: se reutiliza (se vincula) en vez de crear otra.
    // También la que quedó con su código provisional M- sin vincular (importación anterior cortada): no se duplica.
    const claves = [normalizarCodigo(o.nombre), codigoProvisional(o.id, 'M'), codigoProvisional(o.id, 'M', true)]
    const mismaClave = !vinculada && !codigo ? e.ubicaciones.find((u) => u.activa && claves.includes(u.codigo) && !objetoDe(u)) : undefined
    if (vinculada) r = { nombre: `${vinculada.codigo} · ${vinculada.nombre}`, destino: { id: vinculada.id }, crear: null }
    else if (mismaClave) r = { nombre: `${mismaClave.codigo} · ${mismaClave.nombre} (se vincula a este mueble)`, destino: { id: mismaClave.id }, crear: null,
      vincular: { op: 'vincular', id: mismaClave.id, objeto: { objeto_id: o.id, objeto_nombre: o.nombre.slice(0, 120) } } }
    else if (codigo && x.destinoDe.get(codigo)) {
      const destino = x.destinoDe.get(codigo)!
      r = { nombre: nombreDe(o), destino: 'id' in destino ? destino : null, crear: 'ref' in destino ? plan.cambios.find((c) => c.clave === `crear:${codigo}`)?.op ?? null : null }
    } else {
      const ref = provisional(o.id, 'M')
      r = { nombre: `${nombreDe(o)} (nueva ubicación ${ref})`, destino: null, crear: { op: 'crear', ref, datos: { codigo: ref, nombre: nombreVisible(o.nombre).slice(0, 120) || ref, tipo: 'MUEBLE', padre: null }, objeto: { objeto_id: o.id, objeto_nombre: o.nombre.slice(0, 120) } } }
    }
    return (plan.muebles[o.id] = r)
  }

  // Cajas que estaban en FAST LOOK y ya no están en el modelo (p. ej. se cortó y pegó: Sweet Home 3D le da otro id).
  const enModelo = new Set(e.objetos.map((o) => o.id))
  const publicadas = new Map((e.publicado?.muebles ?? []).map((m) => [m.id, m]))
  const perdidas = e.ubicaciones.filter((u) => u.activa && u.tipo === 'COMPARTIMENTO' && objetoDe(u) && !enModelo.has(objetoDe(u)!))
  const productosDe = (id: string) => e.asignaciones.filter((a) => a.ubicacion_id === id).length

  for (const caja of cajas) {
    const huerfana = x.existentesPorObjeto.has(caja.id) ? undefined
      : e.ubicaciones.find((u) => u.activa && !objetoDe(u) && (u.codigo === codigoProvisional(caja.id, 'C') || u.codigo === codigoProvisional(caja.id, 'C', true)))
    const existente = x.existentesPorObjeto.get(caja.id) ?? huerfana ?? null
    const contienen = muebles.filter((m) => contieneVolumen(m, caja))
    const candidatos = contienen.length
      ? contienen.map((m) => ({ objetoId: m.id, nombre: nombreDe(m), contiene: true }))
      : [...muebles].sort((a, b) => Math.hypot(a.x - caja.x, a.y - caja.y) - Math.hypot(b.x - caja.x, b.y - caja.y)).slice(0, 3).map((m) => ({ objetoId: m.id, nombre: nombreDe(m), contiene: false }))
    for (const c of candidatos) mueblePlan(x.porId.get(c.objetoId)!)
    const muebleGuardado = existente ? objetoDeUbicacion(existente.padre_id) : null
    const unico = contienen.length === 1 ? contienen[0].id : undefined
    let sugerido: DecisionCompartimento
    const recuperables: CompartimentoPlan['recuperables'] = []
    if (existente) {
      // El nombre, el código y los productos son de FAST LOOK: sólo puede cambiar el mueble que la contiene (posición física).
      const sigue = muebleGuardado && contienen.some((m) => m.id === muebleGuardado)
      const mueble = sigue || (!contienen.length) ? muebleGuardado : unico
      sugerido = { incluir: !!huerfana || (!sigue && mueble !== undefined && mueble !== muebleGuardado), mueble, identidad: null }
    } else {
      for (const u of perdidas) {
        const antes = publicadas.get(objetoDe(u)!), padre = objetoDeUbicacion(u.padre_id)
        const mismoMueble = !!padre && contienen.some((m) => m.id === padre)
        const parecida = !!antes && [['ancho', 'ancho'], ['profundo', 'profundo'], ['alto', 'alto']].every(([k]) => Math.abs(antes[k as 'ancho'] - caja[k as 'ancho']) <= Math.max(5, antes[k as 'ancho'] * 0.15))
        const cerca = !!antes && Math.hypot(antes.x - caja.x, antes.y - caja.y) <= 150
        if ((mismoMueble && (parecida || !antes)) || (parecida && cerca))
          recuperables.push({ ubicacion: u, productos: productosDe(u.id), motivo: [mismoMueble && 'mismo mueble', parecida && 'medidas parecidas', cerca && 'posición cercana'].filter(Boolean).join(', ') })
      }
      // Fuera de todo mueble = ubicación independiente (mercancía colgada, apoyada o en el suelo); dentro de varios, elige KIKEADMIN.
      sugerido = { incluir: true, mueble: contienen.length ? unico : null, identidad: recuperables.length ? undefined : null }
    }
    plan.compartimentos.push({ objetoId: caja.id, codigo: existente?.codigo ?? provisional(caja.id, 'C'), medidas: textoMedidas(caja), existente, sinVincular: !!huerfana, candidatos, muebleGuardado, recuperables, sugerido })
  }
}

/**
 * Operaciones de las cajas según lo que KIKEADMIN eligió. `previas` son las ya elegidas del plan general (para no crear dos veces un mueble).
 * Lo que falta decidir (mueble ambiguo, «¿es la misma caja?») no se aplica: queda en omitidos.
 */
export function operacionesCompartimentos(plan: PlanImportacion, decisiones: Record<string, Partial<DecisionCompartimento>>, previas: OpImportacion[] = []): { ops: OpImportacion[]; omitidos: string[] } {
  const ops: OpImportacion[] = [], omitidos: string[] = []
  const creadas = new Set(previas.flatMap((o) => o.op === 'crear' ? [o.ref] : []))
  const recuperadas = new Set<string>(), vinculadas = new Set<string>()
  const padreDe = (objetoId: string | null): DestinoImportacion | null => {
    if (!objetoId) return null
    const m = plan.muebles[objetoId]
    if (m?.vincular && m.vincular.op === 'vincular' && !vinculadas.has(m.vincular.id)) { ops.push(m.vincular); vinculadas.add(m.vincular.id) }
    if (m?.destino) return m.destino
    if (!m?.crear || m.crear.op !== 'crear') return null
    if (!creadas.has(m.crear.ref)) { ops.push(m.crear); creadas.add(m.crear.ref) }
    return { ref: m.crear.ref }
  }
  const editarPadre = (u: Ubicacion, padre: DestinoImportacion | null, version = u.version): OpImportacion => ({ op: 'editar', id: u.id, version,
    datos: { codigo: u.codigo, nombre: u.nombre, tipo: u.tipo, padre, instrucciones: u.instrucciones, observaciones: u.observaciones, orden: u.orden } })
  const mismoPadre = (u: Ubicacion, p: DestinoImportacion | null) => (p && 'id' in p ? p.id : null) === u.padre_id && !(p && 'ref' in p)
  for (const c of plan.compartimentos) {
    const d = { ...c.sugerido, ...decisiones[c.objetoId] }
    if (!d.incluir) continue
    if (d.mueble === undefined) { omitidos.push(`${c.codigo}: elige el mueble que la contiene.`); continue }
    if (!c.existente && d.identidad === undefined) { omitidos.push(`${c.codigo}: indica si es una caja nueva o la misma que desapareció.`); continue }
    const objeto = { objeto_id: c.objetoId, objeto_nombre: NOMBRE_COMPARTIMENTO }
    if (c.existente) {
      if (c.sinVincular) ops.push({ op: 'vincular', id: c.existente.id, objeto })
      if (d.mueble !== c.muebleGuardado) { const p = padreDe(d.mueble); if (!mismoPadre(c.existente, p)) ops.push(editarPadre(c.existente, p, c.existente.version + (c.sinVincular ? 1 : 0))) }
      continue
    }
    if (d.identidad) {
      const r = c.recuperables.find((x) => x.ubicacion.id === d.identidad)
      if (!r) { omitidos.push(`${c.codigo}: la ubicación elegida ya no es candidata.`); continue }
      if (recuperadas.has(r.ubicacion.id)) { omitidos.push(`${c.codigo}: ${r.ubicacion.codigo} ya se recuperó con otra caja.`); continue }
      recuperadas.add(r.ubicacion.id)
      const p = padreDe(d.mueble)
      ops.push({ op: 'vincular', id: r.ubicacion.id, objeto })
      if (!mismoPadre(r.ubicacion, p)) ops.push(editarPadre(r.ubicacion, p, r.ubicacion.version + 1)) // vincular_ubicacion_3d sube la versión
      continue
    }
    ops.push({ op: 'crear', ref: c.codigo, datos: { codigo: c.codigo, nombre: NOMBRE_SIN_ASIGNAR, tipo: 'COMPARTIMENTO', padre: padreDe(d.mueble) }, objeto })
  }
  return { ops, omitidos }
}

/** Cambios elegidos, en orden y sin dependencias rotas (si se desmarca la creación de V1, sus hijos tampoco se aplican). */
export function operacionesElegidas(plan: PlanImportacion, elegidos: Set<string>): { ops: OpImportacion[]; omitidos: string[] } {
  const aplicados = new Set<string>(), omitidos: string[] = [], ops: OpImportacion[] = []
  for (const c of plan.cambios) {
    if (!elegidos.has(c.clave)) continue
    const falta = (c.requiere || []).find((r) => !aplicados.has(r))
    if (falta) { omitidos.push(`${c.texto}: requiere ${falta.replace(/^crear:/, 'crear ')}`); continue }
    aplicados.add(c.clave); ops.push(c.op)
  }
  return { ops, omitidos }
}

// ---------- aplicación (servidor) ----------

export type LlamarRpc = (nombre: string, parametros: Record<string, unknown>) => Promise<unknown>
export interface ResultadoImportacion {
  hechos: number; total: number; creadas: number; actualizadas: number; vinculadas: number; asignadas: number; error: string | null
  /** código → id de lo creado, para que los lotes siguientes usen el id. */
  ids: Record<string, string>
}

/** Cambia las referencias a ubicaciones ya creadas (por código) por su id. */
export function resolverReferencias(ops: OpImportacion[], ids: Record<string, string>): OpImportacion[] {
  const r = (d: DestinoImportacion | null): DestinoImportacion | null => d && 'ref' in d && ids[d.ref] ? { id: ids[d.ref] } : d
  return ops.map((op) => op.op === 'crear' || op.op === 'editar' ? { ...op, datos: { ...op.datos, padre: r(op.datos.padre) } } as OpImportacion
    : op.op === 'asignar' ? { ...op, ubicacion: r(op.ubicacion)! } : op)
}
/** Lotes pequeños: cada petición al servidor termina mucho antes del límite de tiempo de Vercel. */
export function lotesImportacion(ops: OpImportacion[], tamano = 20): OpImportacion[][] {
  const lotes: OpImportacion[][] = []
  for (let i = 0; i < ops.length; i += tamano) lotes.push(ops.slice(i, i + tamano))
  return lotes
}

/**
 * Aplica las operaciones una por una con las funciones existentes (cada una exige KIKEADMIN en la base y no duplica:
 * el código es único y asignar es único por ubicación + producto). Se detiene en el primer error; repetir la importación
 * después es seguro porque el plan nuevo ya ve lo que sí se aplicó.
 */
export async function ejecutarImportacion(ops: OpImportacion[], rpc: LlamarRpc): Promise<ResultadoImportacion> {
  const r: ResultadoImportacion = { hechos: 0, total: ops.length, creadas: 0, actualizadas: 0, vinculadas: 0, asignadas: 0, error: null, ids: {} }
  const creadas = new Map<string, string>()
  const resolver = (d: DestinoImportacion | null) => {
    if (!d) return null
    if ('id' in d) return d.id
    const id = creadas.get(d.ref)
    if (!id) throw new Error(`La ubicación ${d.ref} no se creó en esta importación.`)
    return id
  }
  const datos = (d: { codigo: string; nombre: string; tipo: TipoUbicacion; padre: DestinoImportacion | null; instrucciones?: string | null; observaciones?: string | null; orden?: number }) =>
    ({ codigo: d.codigo, nombre: d.nombre, tipo: d.tipo, padre_id: resolver(d.padre), instrucciones: d.instrucciones ?? null, observaciones: d.observaciones ?? null, orden: d.orden ?? 0 })
  for (const op of ops) {
    try {
      if (op.op === 'crear') {
        const res = await rpc('guardar_ubicacion', { p_id: null, p_version: null, p_datos: datos(op.datos) }) as { id?: string } | null
        if (!res?.id) throw new Error(`No se recibió el id de ${op.datos.codigo}.`)
        creadas.set(op.ref, res.id); r.ids[op.ref] = res.id; r.creadas++
        await rpc('vincular_ubicacion_3d', { p_id: res.id, p_referencia: { version: 1, ...op.objeto } })
      } else if (op.op === 'editar') {
        await rpc('guardar_ubicacion', { p_id: op.id, p_version: op.version, p_datos: datos(op.datos) }); r.actualizadas++
      } else if (op.op === 'vincular') {
        await rpc('vincular_ubicacion_3d', { p_id: op.id, p_referencia: { version: 1, ...op.objeto } }); r.vinculadas++
      } else {
        await rpc('asignar_producto_ubicacion', { p_producto_id: op.productoId, p_ubicacion_id: resolver(op.ubicacion), p_rol: op.rol, p_notas: null }); r.asignadas++
      }
      r.hechos++
    } catch (error) {
      const etiqueta = op.op === 'crear' ? op.datos.codigo : op.op === 'editar' ? op.datos.codigo : op.op === 'vincular' ? op.objeto.objeto_nombre : op.productoId
      r.error = `Se detuvo en ${op.op} ${etiqueta}: ${error instanceof Error ? error.message.replace(/^[A-Z_]+:\s*/, '') : 'error desconocido'}`
      break
    }
  }
  return r
}
