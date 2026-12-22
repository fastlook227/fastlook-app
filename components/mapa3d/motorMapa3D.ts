// FAST LOOK 3D · motor del visor (three.js, sin React). Lo monta VisorMapa3D y también el arnés de capturas de prueba.
// Reproduce la colocación de Sweet Home 3D: cada modelo se escala a su caja ancho × alto × profundo, se centra,
// se apoya en su elevación y gira -ángulo alrededor del eje vertical. Unidades: cm. Mundo: X = x del plano, Z = y del plano.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import {
  ajustarEscalaAuto, ALTURA_OJOS, contieneVolumen, crearMallaNavegacion, frenteMueble, posicionFoco, direccionYaw, escalaInicial, escalaMaxima, limitesDistribucion, moverConColision, obstaculos, puntoCaminar, puntoInicio,
  rotacionDesdeYaw, tramosPared, zonaAlcanzable, type CalidadMapa, type DistribucionMapa, type EstadoAuto, type MallaNavegacion, type MuebleSh3d, type Segmento,
} from '../../utils/mapa3d'

export type ModoMapa = 'recorrido' | 'aerea'
export interface MarcadorMapa { id: string; punto: [number, number, number]; destacado?: boolean }
/**
 * Contorno punteado sobre la caja real de un mueble, con la lista de compartimentos invisibles que lo comparten.
 * Si dos compartimentos heredan el mismo mueble, van en el mismo contorno (`ubicaciones.length > 1`) y la UI pide elegir.
 */
export interface ContornoMapa {
  caja: Pick<MuebleSh3d, 'x' | 'y' | 'elevacion' | 'angulo' | 'ancho' | 'profundo' | 'alto'>
  ubicaciones: { id: string; codigo: string }[]
  destacado?: boolean
}
/** Lo que muestra el diagnóstico de KIKEADMIN. fps y cuadroMs son null en reposo (no se dibuja si nada cambia). */
export interface EstadisticasMapa { fps: number | null; cuadroMs: number | null; llamadas: number; triangulos: number; calidad: CalidadMapa; escala: number }
export interface OpcionesMotor {
  distribucion: DistribucionMapa
  ruta: string
  /** Encabezados para descargar los modelos (sesión: los archivos no son públicos). */
  encabezados?: HeadersInit
  calidad: CalidadMapa
  onProgreso?: (cargados: number, total: number) => void
  onListo?: (info: { inicioAjustado: boolean }) => void
  onSeleccion?: (mueble: MuebleSh3d | null, punto: [number, number, number] | null) => void
  onContorno?: (ubicaciones: { id: string; codigo: string }[]) => void
  onModo?: (modo: ModoMapa) => void
  onError?: (mensaje: string) => void
}
export interface MotorMapa {
  modo: (modo: ModoMapa) => void
  enfocar: (objetoId: string | null, punto?: [number, number, number] | null) => void
  /** Vuelve a la vista aérea inicial (toda la tienda) sin quitar el resaltado. */
  general: () => void
  caminarA: (objetoId: string) => boolean
  marcadores: (lista: MarcadorMapa[]) => void
  /** Contornos punteados de compartimentos invisibles. Lista vacía los apaga. */
  contornos: (lista: ContornoMapa[]) => void
  mover: (adelante: number, lateral: number) => void
  girar: (dx: number, dy: number) => void
  /** Cambia la calidad sin recrear el visor (sólo la resolución interna). */
  calidad: (calidad: CalidadMapa) => void
  estadisticas: () => EstadisticasMapa
  destruir: () => void
}

const VELOCIDAD = 140 // cm/s caminando
// Con ESPACIO: rápido pero sin saltar paredes (moverConColision avanza en pasos más cortos que el radio de la persona).
const FACTOR_RAPIDO = 2.5
const GIRO = 1.8 // rad/s con flechas

/** Normaliza un modelo como Sweet Home 3D y lo coloca en su sitio. */
export function colocarMueble(modelo: THREE.Object3D, caja: THREE.Box3, m: MuebleSh3d): THREE.Group {
  const tam = caja.getSize(new THREE.Vector3()), centro = caja.getCenter(new THREE.Vector3())
  const interior = modelo.clone(true)
  interior.position.set(-centro.x, -caja.min.y, -centro.z)
  const escala = new THREE.Group()
  escala.add(interior)
  escala.scale.set((m.espejo ? -1 : 1) * m.ancho / (tam.x || 1), m.alto / (tam.y || 1), m.profundo / (tam.z || 1))
  const pieza = new THREE.Group()
  pieza.add(escala)
  pieza.rotation.y = -m.angulo
  pieza.position.set(m.x, m.elevacion, m.y)
  pieza.userData.muebleId = m.id
  pieza.name = m.nombre
  if (m.color) interior.traverse((o) => {
    const malla = o as THREE.Mesh
    if (!malla.isMesh) return
    const color = new THREE.Color(m.color!)
    malla.material = (Array.isArray(malla.material) ? malla.material : [malla.material]).map((mat) => { const c = (mat as THREE.MeshPhongMaterial).clone(); c.color = color; return c })
  })
  return pieza
}

const COLORES_NOMBRE: [RegExp, string][] = [[/white|blanc/i, '#f4f4f4'], [/black|noir|negro/i, '#161616'], [/silver|chrom|metal/i, '#c3c6ca'],
  [/red|rouge|rojo/i, '#c41a1a'], [/dkdk/i, '#2b2b2b'], [/dk|dark/i, '#4a4a4a'], [/grey|gray|gris/i, '#8a8f96']]
export const colorPorNombre = (nombre: string) => COLORES_NOMBRE.find(([r]) => r.test(nombre))?.[1] ?? '#8a8f96'

/** Descarga y lee un OBJ con su MTL (si lo trae). Doble cara: los modelos espejados invierten el sentido de las caras. */
export async function cargarModelo(base: string, ruta: string, senal?: AbortSignal, encabezados?: HeadersInit): Promise<{ objeto: THREE.Group; caja: THREE.Box3 }> {
  // Con DecompressionStream se piden comprimidos (~5 veces menos); sin él (navegadores viejos) llegan tal cual.
  const gzip = typeof DecompressionStream !== 'undefined'
  const headers = new Headers(encabezados); if (gzip) headers.set('X-Mapa-Gzip', '1')
  const texto = async (r: Response) => r.headers.get('content-type')?.startsWith('application/gzip') && r.body
    ? new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).text() : r.text()
  const respuesta = await fetch(`${base}/${ruta}`, { signal: senal, headers })
  if (!respuesta.ok) throw new Error(`No se pudo descargar ${ruta} (${respuesta.status}).`)
  return leerModelo(await texto(respuesta), async (mtl) => {
    const r = await fetch(`${base}/${ruta.slice(0, ruta.lastIndexOf('/') + 1)}${mtl}`, { signal: senal, headers })
    return r.ok ? texto(r) : null
  })
}

/**
 * OBJLoader triangula los polígonos de más de 4 lados en abanico, lo que rellena los cóncavos (p. ej. el marco de puerta en «U»).
 * Sweet Home 3D los triangula bien; aquí se hace lo mismo con recorte de orejas antes de leer el archivo.
 */
export function triangularPoligonosObj(texto: string): string {
  const v: THREE.Vector3[] = []
  return texto.split(/\r?\n/).map((linea) => {
    if (linea.startsWith('v ')) { const [, x, y, z] = linea.trim().split(/\s+/).map(Number); v.push(new THREE.Vector3(x, y, z)); return linea }
    if (!linea.startsWith('f ')) return linea
    const tokens = linea.trim().split(/\s+/).slice(1)
    if (tokens.length <= 4) return linea
    const puntos = tokens.map((t) => { const i = Number.parseInt(t, 10); return v[i < 0 ? v.length + i : i - 1] })
    if (puntos.some((p) => !p)) return linea
    // Normal de Newell para proyectar el polígono a su plano.
    const n = new THREE.Vector3()
    puntos.forEach((a, i) => { const b = puntos[(i + 1) % puntos.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y) })
    const eje = Math.abs(n.x) > Math.abs(n.y) && Math.abs(n.x) > Math.abs(n.z) ? 'x' : Math.abs(n.y) > Math.abs(n.z) ? 'y' : 'z'
    const plano = puntos.map((p) => eje === 'x' ? new THREE.Vector2(p.y, p.z) : eje === 'y' ? new THREE.Vector2(p.x, p.z) : new THREE.Vector2(p.x, p.y))
    const triangulos = THREE.ShapeUtils.triangulateShape(plano, [])
    if (!triangulos.length) return linea
    // triangulateShape puede invertir el sentido; se conserva el del polígono original.
    const original = THREE.ShapeUtils.isClockWise(plano)
    return triangulos.map(([a, b, c]) => {
      const horario = THREE.ShapeUtils.isClockWise([plano[a], plano[b], plano[c]])
      return `f ${(horario === original ? [a, b, c] : [a, c, b]).map((i) => tokens[i]).join(' ')}`
    }).join('\n')
  }).join('\n')
}

export async function leerModelo(textoObj: string, leerMtl: (nombre: string) => Promise<string | null>): Promise<{ objeto: THREE.Group; caja: THREE.Box3 }> {
  const cargador = new OBJLoader()
  const mtl = /^mtllib\s+(.+)$/m.exec(textoObj)?.[1]?.trim()
  const textoMtl = mtl ? await leerMtl(mtl) : null
  if (textoMtl) { const materiales = new MTLLoader().parse(textoMtl, ''); materiales.preload(); cargador.setMaterials(materiales) }
  const objeto = cargador.parse(triangularPoligonosObj(textoObj))
  objeto.traverse((o) => {
    const malla = o as THREE.Mesh
    if (!malla.isMesh) return
    for (const mat of Array.isArray(malla.material) ? malla.material : [malla.material]) {
      mat.side = THREE.DoubleSide
      // Modelos de catálogo sin .mtl: color según el nombre del material (white, black, silver…), como hace Sweet Home 3D.
      if (!textoMtl && 'color' in mat) (mat as THREE.MeshPhongMaterial).color.set(colorPorNombre(mat.name))
      if (mat.opacity < 1) { mat.transparent = true; mat.depthWrite = false }
    }
  })
  return { objeto, caja: new THREE.Box3().setFromObject(objeto) }
}

const claveMaterial = (m: THREE.Material) => {
  const c = m as THREE.MeshPhongMaterial
  return [m.type, m.name, c.color?.getHexString(), c.specular?.getHexString(), c.shininess, m.opacity, m.transparent, c.flatShading, m.side, m.depthWrite].join('|')
}

/**
 * OBJLoader crea un grupo (= una llamada de dibujo) cada vez que el archivo cambia de material: el Cascos original
 * tenía 23 444. Aquí se juntan todos los triángulos de un mismo material del modelo en una sola malla.
 * La geometría y la apariencia no cambian; sólo cuántas veces se le pide dibujar a la GPU.
 */
export function fusionarPorMaterial(objeto: THREE.Object3D): THREE.Group {
  objeto.updateMatrixWorld(true)
  const lotes = new Map<string, { material: THREE.Material; partes: { geo: THREE.BufferGeometry; inicio: number; cuenta: number }[]; vertices: number }>()
  const intactos: THREE.Object3D[] = []
  const usadas = new Set<THREE.BufferGeometry>()
  objeto.traverse((o) => {
    const malla = o as THREE.Mesh
    if (!malla.isMesh) { if (o !== objeto && !o.children.length) intactos.push(o); return }
    const geo = malla.geometry
    // shortcut: sólo se fusiona lo que produce OBJLoader (sin índice, sin colores por vértice, sin transformación propia); lo demás queda igual.
    if (geo.index || geo.attributes.color || !geo.attributes.normal || !malla.matrixWorld.equals(new THREE.Matrix4())) { intactos.push(malla); return }
    const materiales = Array.isArray(malla.material) ? malla.material : [malla.material]
    const total = geo.attributes.position.count
    const grupos = geo.groups.length ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }]
    for (const g of grupos) {
      const material = materiales[g.materialIndex ?? 0] ?? materiales[0]
      const clave = claveMaterial(material)
      const lote = lotes.get(clave) ?? { material, partes: [], vertices: 0 }
      const cuenta = Math.min(g.count, total - g.start)
      if (cuenta <= 0) continue
      lote.partes.push({ geo, inicio: g.start, cuenta }); lote.vertices += cuenta
      lotes.set(clave, lote)
    }
    usadas.add(geo)
  })
  const salida = new THREE.Group()
  salida.name = objeto.name
  for (const { material, partes, vertices } of lotes.values()) {
    const posicion = new Float32Array(vertices * 3), normal = new Float32Array(vertices * 3)
    let cursor = 0
    for (const p of partes) {
      posicion.set((p.geo.attributes.position.array as Float32Array).subarray(p.inicio * 3, (p.inicio + p.cuenta) * 3), cursor * 3)
      normal.set((p.geo.attributes.normal.array as Float32Array).subarray(p.inicio * 3, (p.inicio + p.cuenta) * 3), cursor * 3)
      cursor += p.cuenta
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(posicion, 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
    salida.add(new THREE.Mesh(geo, material))
  }
  for (const o of intactos) salida.add(o)
  for (const geo of usadas) geo.dispose()
  return salida
}

/** Paredes con huecos de puertas y piso del color de Sweet Home 3D. */
export function construirEstructura(d: DistribucionMapa): THREE.Group {
  const grupo = new THREE.Group()
  grupo.name = 'estructura'
  const material = new THREE.MeshLambertMaterial({ color: '#efefef' })
  const puertas = d.muebles.filter((m) => m.tipo === 'PUERTA')
  for (const pared of d.paredes) {
    const dx = pared.x2 - pared.x1, dy = pared.y2 - pared.y1, largo = Math.hypot(dx, dy), ux = dx / largo, uy = dy / largo
    for (const t of tramosPared(pared, puertas)) {
      const malla = new THREE.Mesh(new THREE.BoxGeometry(t.hasta - t.desde, t.tope - t.base, pared.grosor), material)
      const medio = (t.desde + t.hasta) / 2
      malla.position.set(pared.x1 + ux * medio, (t.base + t.tope) / 2, pared.y1 + uy * medio)
      malla.rotation.y = -Math.atan2(dy, dx)
      grupo.add(malla)
    }
  }
  const l = limitesDistribucion(d), margen = 150
  const piso = new THREE.Mesh(new THREE.PlaneGeometry(l.maxX - l.minX + margen * 2, l.maxY - l.minY + margen * 2), new THREE.MeshLambertMaterial({ color: d.ambiente.suelo }))
  piso.rotation.x = -Math.PI / 2
  piso.position.set((l.minX + l.maxX) / 2, 0, (l.minY + l.maxY) / 2)
  piso.name = 'piso'
  grupo.add(piso)
  return grupo
}

export function crearMotorMapa(contenedor: HTMLElement, o: OpcionesMotor): MotorMapa {
  const d = o.distribucion
  // El suavizado (MSAA) sólo se puede fijar al crear el lienzo; después la calidad cambia la resolución interna.
  const renderer = new THREE.WebGLRenderer({ antialias: o.calidad !== 'rendimiento', powerPreference: 'high-performance', preserveDrawingBuffer: false })
  const dpr = () => window.devicePixelRatio || 1
  const nav = navigator as Navigator & { deviceMemory?: number }
  let calidad = o.calidad
  let auto: EstadoAuto = { escala: escalaInicial(calidad, dpr(), nav.hardwareConcurrency, nav.deviceMemory), ultimoCambio: 0, buenas: 0, cuadroAntes: null, bajarBloqueado: false }
  renderer.setPixelRatio(auto.escala)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  contenedor.appendChild(renderer.domElement)
  renderer.domElement.style.touchAction = 'none'
  renderer.domElement.tabIndex = 0

  const escena = new THREE.Scene()
  escena.background = new THREE.Color(d.ambiente.cielo)
  escena.add(new THREE.HemisphereLight('#ffffff', '#6b6b6b', 1.6))
  const sol = new THREE.DirectionalLight('#ffffff', 1.4)
  sol.position.set(400, 900, 300)
  escena.add(sol, new THREE.AmbientLight('#ffffff', 0.5))
  escena.add(construirEstructura(d))

  const l = limitesDistribucion(d), centro = new THREE.Vector3((l.minX + l.maxX) / 2, 0, (l.minY + l.maxY) / 2)
  const segmentos: Segmento[] = obstaculos(d)
  // Malla de navegación de «Caminar aquí»: se calcula la primera vez que se usa, no al abrir el mapa.
  let malla: MallaNavegacion | null = null
  const inicio = puntoInicio(d, segmentos)
  const jugador = { x: inicio.x, y: inicio.y, yaw: inicio.yaw, pitch: 0.08 }

  const camaraRecorrido = new THREE.PerspectiveCamera(70, 1, 5, 20000)
  camaraRecorrido.rotation.order = 'YXZ'
  const camaraAerea = new THREE.PerspectiveCamera(50, 1, 10, 50000)
  const aerea = d.camaras.aerea
  camaraAerea.position.copy(aerea ? new THREE.Vector3(aerea.x, aerea.z, aerea.y) : centro.clone().add(new THREE.Vector3(0, 1200, 900)))
  const posicionGeneral = camaraAerea.position.clone()
  const controles = new OrbitControls(camaraAerea, renderer.domElement)
  controles.target.copy(centro)
  controles.enableDamping = true
  controles.maxPolarAngle = Math.PI / 2 - 0.05
  controles.minDistance = 80
  controles.maxDistance = 6000
  controles.update()

  let modo: ModoMapa = 'aerea'
  const piezas = new Map<string, THREE.Group>()
  const raiz = new THREE.Group()
  escena.add(raiz)
  const resaltado = new THREE.Group()
  escena.add(resaltado)
  const grupoMarcadores = new THREE.Group()
  escena.add(grupoMarcadores)
  const geoMarcador = new THREE.SphereGeometry(5, 16, 12)
  const matMarcador = new THREE.MeshBasicMaterial({ color: '#101010' }), matDestacado = new THREE.MeshBasicMaterial({ color: '#d60000' })
  // Contornos de compartimentos invisibles: wireframes punteados + caja transparente clicable. Raíz independiente para apagarlos de una pasada.
  const grupoContornos = new THREE.Group()
  escena.add(grupoContornos)
  const matContorno = new THREE.LineDashedMaterial({ color: '#d60000', dashSize: 6, gapSize: 4 })
  const matContornoDestacado = new THREE.LineDashedMaterial({ color: '#ffcf00', dashSize: 6, gapSize: 3, linewidth: 2 })
  const matContornoPick = new THREE.MeshBasicMaterial({ visible: false })
  let animacionFoco: { desde: THREE.Vector3; hasta: THREE.Vector3; objetivoDesde: THREE.Vector3; objetivoHasta: THREE.Vector3; t: number } | null = null

  const teclas = new Set<string>()
  const entrada = { adelante: 0, lateral: 0 }
  const reloj = new THREE.Clock()
  const abortar = new AbortController()
  let destruido = false
  // Render bajo demanda: sólo se dibuja si algo cambió (cámara, carga, selección, tamaño). En reposo la GPU descansa.
  let sucio = true
  const pedirRender = () => { sucio = true }
  controles.addEventListener('change', pedirRender)
  let pinHasta = 0 // el marcador rojo rebota unos segundos tras seleccionar y luego se queda quieto
  const cuadros: number[] = [] // marcas de tiempo de los últimos cuadros dibujados
  // Cambiar la resolución reasigna el lienzo en la GPU y congela un instante: la automática lo aplica en la siguiente pausa.
  let escalaPendiente: number | null = null
  let ultimaInfo = { llamadas: 0, triangulos: 0 }

  const ajustarTamano = () => {
    const ancho = contenedor.clientWidth || 1, alto = contenedor.clientHeight || 1
    renderer.setSize(ancho, alto, false)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    for (const c of [camaraRecorrido, camaraAerea]) { c.aspect = ancho / alto; c.updateProjectionMatrix() }
    pedirRender()
  }
  const observador = new ResizeObserver(ajustarTamano)
  observador.observe(contenedor)
  ajustarTamano()

  const fijarModo = (nuevo: ModoMapa) => {
    modo = nuevo
    controles.enabled = modo === 'aerea'
    pedirRender()
    o.onModo?.(modo)
  }
  fijarModo('aerea')

  // ---------- carga de modelos (uno por archivo, clonado por pieza) ----------
  const rutas = [...new Set(d.muebles.flatMap((m) => m.modelo ? [m.modelo] : []))]
  let cargados = 0
  o.onProgreso?.(0, rutas.length)
  const modelos = new Map<string, Promise<{ objeto: THREE.Group; caja: THREE.Box3 }>>()
  for (const ruta of rutas) modelos.set(ruta, cargarModelo(o.ruta, ruta, abortar.signal, o.encabezados).then((r) => {
    cargados++; if (!destruido) o.onProgreso?.(cargados, rutas.length)
    return { objeto: fusionarPorMaterial(r.objeto), caja: r.caja }
  }))
  // Volúmenes de selección: cajas invisibles (material.visible = false: cero llamadas de dibujo) que sí reciben clics.
  const geoVolumen = new THREE.BoxGeometry(1, 1, 1), matVolumen = new THREE.MeshBasicMaterial({ visible: false })
  for (const m of d.muebles) {
    if (m.tipo !== 'VOLUMEN') continue
    const caja = new THREE.Mesh(geoVolumen, matVolumen)
    caja.scale.set(m.ancho, m.alto, m.profundo)
    caja.position.set(0, m.alto / 2, 0)
    const pieza = new THREE.Group()
    pieza.add(caja)
    pieza.rotation.y = -m.angulo
    pieza.position.set(m.x, m.elevacion, m.y)
    pieza.userData = { muebleId: m.id, volumen: true }
    pieza.name = m.nombre
    piezas.set(m.id, pieza)
    raiz.add(pieza)
  }
  Promise.all(d.muebles.map(async (m) => {
    if (!m.modelo) return
    const { objeto, caja } = await modelos.get(m.modelo)!
    if (destruido) return
    const pieza = colocarMueble(objeto, caja, m)
    piezas.set(m.id, pieza)
    raiz.add(pieza)
    pedirRender()
  })).then(() => { if (!destruido) o.onListo?.({ inicioAjustado: inicio.ajustado }) })
    .catch((e) => { if (!destruido && (e as Error).name !== 'AbortError') o.onError?.(e instanceof Error ? e.message : 'No se pudo cargar el modelo.') })

  // ---------- selección y resaltado ----------
  const rayo = new THREE.Raycaster()
  const puntero = new THREE.Vector2()
  const camaraActiva = () => modo === 'aerea' ? camaraAerea : camaraRecorrido
  const resaltar = (id: string | null, punto?: [number, number, number] | null) => {
    resaltado.traverse((x) => { const malla = x as THREE.Mesh; if (x !== resaltado) { malla.geometry?.dispose(); (malla.material as THREE.Material | undefined)?.dispose?.() } })
    resaltado.clear()
    pinHasta = performance.now() + 2500
    pedirRender()
    const pieza = id ? piezas.get(id) : undefined
    const caja = pieza ? new THREE.Box3().setFromObject(pieza) : null
    if (caja) resaltado.add(new THREE.Box3Helper(caja, new THREE.Color('#d60000')))
    const lugar = punto ? new THREE.Vector3(...punto) : caja ? new THREE.Vector3(caja.getCenter(new THREE.Vector3()).x, caja.max.y, caja.getCenter(new THREE.Vector3()).z) : null
    if (lugar) {
      const pin = new THREE.Mesh(new THREE.ConeGeometry(9, 26, 16), new THREE.MeshBasicMaterial({ color: '#d60000' }))
      pin.rotation.x = Math.PI
      pin.position.copy(lugar).add(new THREE.Vector3(0, 22, 0))
      pin.userData.base = pin.position.y
      pin.name = 'pin'
      resaltado.add(pin)
    }
    return { caja, lugar }
  }
  const enfocar = (id: string | null, punto?: [number, number, number] | null) => {
    const { caja, lugar } = resaltar(id, punto)
    if (!lugar || modo !== 'aerea') return
    const m = id ? d.muebles.find((x) => x.id === id) : undefined
    // Un compartimento se mira a su centro; lo demás, a su marcador.
    const objetivo = m?.tipo === 'VOLUMEN' && caja ? caja.getCenter(new THREE.Vector3()) : lugar
    const tam = caja ? caja.getSize(new THREE.Vector3()).length() : 80
    const distancia = Math.max(220, tam * 2.2)
    // Ni paredes ni muebles entre la cámara y el objetivo (sin contar el propio objeto ni el mueble que lo contiene). Sólo cajas: barato.
    const dentro = m ?? { x: objetivo.x, y: objetivo.z, elevacion: objetivo.y, angulo: 0, ancho: 0, profundo: 0, alto: 0 }
    const contienen = d.muebles.filter((x) => x.tipo === 'MUEBLE' && x.id !== id && contieneVolumen(x, dentro))
    // Otras cajas también estorban: en repisas apiladas una caja tapa a la de abajo.
    const estorban = d.muebles.filter((x) => (x.tipo === 'MUEBLE' || x.tipo === 'VOLUMEN') && x.id !== id && !contienen.includes(x))
    // Un compartimento se ve por el frente de su mueble (el más chico que lo contiene).
    const mueble = m?.tipo === 'VOLUMEN' ? [...contienen].sort((a, b) => a.ancho * a.profundo * a.alto - b.ancho * b.profundo * b.alto)[0] : undefined
    const p = posicionFoco([objetivo.x, objetivo.z, objetivo.y], [camaraAerea.position.x, camaraAerea.position.z, camaraAerea.position.y], distancia, d.paredes, estorban, mueble && frenteMueble(mueble))
    animacionFoco = { desde: camaraAerea.position.clone(), hasta: new THREE.Vector3(p[0], p[2], p[1]), objetivoDesde: controles.target.clone(), objetivoHasta: objetivo.clone(), t: 0 }
  }
  // En primera persona no se mueve a nadie (no atraviesa nada): sólo gira la mirada con suavidad hacia el compartimento.
  let animacionMirada: { yaw: number; pitch: number; yawHasta: number; pitchHasta: number; t: number } | null = null
  const mirarA = (m: MuebleSh3d) => {
    const fx = m.x - jugador.x, fy = m.y - jugador.y, z = m.elevacion + m.alto / 2
    let yawHasta = Math.atan2(-fx, fy)
    while (yawHasta - jugador.yaw > Math.PI) yawHasta -= 2 * Math.PI
    while (yawHasta - jugador.yaw < -Math.PI) yawHasta += 2 * Math.PI
    animacionMirada = { yaw: jugador.yaw, pitch: jugador.pitch, yawHasta, pitchHasta: Math.max(-1.2, Math.min(1.2, Math.atan2(ALTURA_OJOS - z, Math.hypot(fx, fy)))), t: 0 }
  }
  let arrastre: { x: number; y: number; movido: boolean; id: number } | null = null
  const alPresionar = (e: PointerEvent) => {
    arrastre = { x: e.clientX, y: e.clientY, movido: false, id: e.pointerId }
    renderer.domElement.focus({ preventScroll: true })
  }
  const alMover = (e: PointerEvent) => {
    if (!arrastre || arrastre.id !== e.pointerId) return
    const dx = e.clientX - arrastre.x, dy = e.clientY - arrastre.y
    if (Math.abs(dx) + Math.abs(dy) > 4) arrastre.movido = true
    if (modo === 'recorrido' && arrastre.movido) { girar(dx * 0.005, dy * 0.005); arrastre.x = e.clientX; arrastre.y = e.clientY }
  }
  const alSoltar = (e: PointerEvent) => {
    if (!arrastre || arrastre.id !== e.pointerId) return
    const fueClic = !arrastre.movido
    arrastre = null
    if (!fueClic) return
    const r = renderer.domElement.getBoundingClientRect()
    puntero.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    rayo.setFromCamera(puntero, camaraActiva())
    // Los contornos se raycastean primero: si el clic cae en uno (antes que cualquier mueble), abre su panel sin seleccionar el mueble de atrás.
    if (grupoContornos.children.length) {
      const impactoContorno = rayo.intersectObjects(grupoContornos.children, true)
        .find((i) => i.object.userData.contornoPick)
      if (impactoContorno) {
        const impactosMuebles = rayo.intersectObjects(raiz.children, true)
        const muebleAntes = impactosMuebles[0] && impactosMuebles[0].distance < impactoContorno.distance
        if (!muebleAntes) {
          const ubis = impactoContorno.object.userData.ubicaciones as { id: string; codigo: string }[] | undefined
          if (ubis?.length) { o.onContorno?.(ubis); return }
        }
      }
    }
    const impactos = rayo.intersectObjects(raiz.children, true)
    const muebleDe = (objeto: THREE.Object3D | undefined) => {
      let nodo: THREE.Object3D | null = objeto ?? null
      while (nodo && !nodo.userData.muebleId) nodo = nodo.parent
      return nodo ? d.muebles.find((m) => m.id === nodo!.userData.muebleId) ?? null : null
    }
    // Un compartimento (volumen) está dentro de su mueble: gana si lo primero que toca el rayo es ese mueble (nunca una pared u otro mueble).
    // El vidrio (material casi transparente) no tapa: cuenta lo primero opaco o el propio volumen.
    const transparente = (i: THREE.Intersection) => { const m = (i.object as THREE.Mesh).material, mat = Array.isArray(m) ? m[i.face?.materialIndex ?? 0] : m; return !!mat?.transparent && mat.opacity < 0.5 }
    const volumen = impactos.find((i) => i.object.parent?.userData.volumen)
    const primero = muebleDe(impactos.find((i) => i === volumen || !transparente(i))?.object)
    const enVolumen = volumen ? muebleDe(volumen.object) : null
    const impacto = volumen && primero && enVolumen && (primero === enVolumen || contieneVolumen(primero, enVolumen)) ? volumen : impactos[0]
    const mueble = impacto === volumen ? enVolumen : primero
    const punto: [number, number, number] | null = impacto ? [impacto.point.x, impacto.point.y, impacto.point.z].map((n) => Math.round(n * 10) / 10) as [number, number, number] : null
    if (mueble?.tipo === 'VOLUMEN') { if (modo === 'aerea') enfocar(mueble.id); else { resaltar(mueble.id); mirarA(mueble) } }
    else resaltar(mueble?.id ?? null)
    o.onSeleccion?.(mueble, punto)
  }
  const esCampo = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
  // ESPACIO en un botón, enlace o control lo activa (accesibilidad): ahí no se usa para correr.
  const esControl = (t: EventTarget | null) => t instanceof HTMLElement && (esCampo(t) || !!t.closest('button, a[href], summary, [role="button"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="tab"]'))
  const alTecla = (e: KeyboardEvent) => {
    if (modo !== 'recorrido' || esCampo(e.target) || e.ctrlKey || e.altKey || e.metaKey) return
    const k = e.key === ' ' ? 'espacio' : e.key.toLowerCase()
    if (k === 'espacio') {
      if (esControl(e.target)) return
      e.preventDefault() // que la página no se desplace mientras se camina
      teclas.add(k); return
    }
    if (['w', 'a', 's', 'd', 'q', 'e', 'r', 'f', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      if (k.startsWith('arrow')) e.preventDefault()
      teclas.add(k)
    }
  }
  const alSoltarTecla = (e: KeyboardEvent) => teclas.delete(e.key === ' ' ? 'espacio' : e.key.toLowerCase())
  const alPerderFoco = () => teclas.clear()
  renderer.domElement.addEventListener('pointerdown', alPresionar)
  window.addEventListener('pointermove', alMover)
  window.addEventListener('pointerup', alSoltar)
  window.addEventListener('keydown', alTecla)
  window.addEventListener('keyup', alSoltarTecla)
  window.addEventListener('blur', alPerderFoco)

  const girar = (dx: number, dy: number) => {
    jugador.yaw += dx
    jugador.pitch = Math.max(-1.2, Math.min(1.2, jugador.pitch + dy))
    if (dx || dy) { animacionMirada = null; pedirRender() } // quien mira manda sobre el giro automático
  }

  renderer.setAnimationLoop(() => {
    const dt = Math.min(reloj.getDelta(), 0.1)
    if (modo === 'recorrido') {
      const t = (k: string) => teclas.has(k) ? 1 : 0
      girar((t('arrowright') + t('e') - t('arrowleft') - t('q')) * GIRO * dt, (t('f') - t('r')) * GIRO * 0.6 * dt)
      const adelante = Math.max(-1, Math.min(1, entrada.adelante + t('w') + t('arrowup') - t('s') - t('arrowdown')))
      const lateral = Math.max(-1, Math.min(1, entrada.lateral + t('d') - t('a')))
      if (adelante || lateral) {
        const [fx, fy] = direccionYaw(jugador.yaw), paso = VELOCIDAD * (teclas.has('espacio') ? FACTOR_RAPIDO : 1) * dt
        // Derecha de quien mira hacia (fx, fy) con y hacia abajo: (-fy, fx).
        const [x, y] = moverConColision(jugador.x, jugador.y, (fx * adelante - fy * lateral) * paso, (fy * adelante + fx * lateral) * paso, segmentos)
        if (x !== jugador.x || y !== jugador.y) pedirRender()
        jugador.x = x; jugador.y = y
      }
      if (animacionMirada) {
        animacionMirada.t = Math.min(1, animacionMirada.t + dt / 0.6)
        const k = 1 - Math.pow(1 - animacionMirada.t, 3)
        jugador.yaw = animacionMirada.yaw + (animacionMirada.yawHasta - animacionMirada.yaw) * k
        jugador.pitch = animacionMirada.pitch + (animacionMirada.pitchHasta - animacionMirada.pitch) * k
        if (animacionMirada.t >= 1) animacionMirada = null
        pedirRender()
      }
      camaraRecorrido.position.set(jugador.x, ALTURA_OJOS, jugador.y)
      camaraRecorrido.rotation.set(-jugador.pitch, rotacionDesdeYaw(jugador.yaw), 0)
    } else {
      if (animacionFoco) {
        animacionFoco.t = Math.min(1, animacionFoco.t + dt / 0.7)
        const k = 1 - Math.pow(1 - animacionFoco.t, 3)
        camaraAerea.position.lerpVectors(animacionFoco.desde, animacionFoco.hasta, k)
        controles.target.lerpVectors(animacionFoco.objetivoDesde, animacionFoco.objetivoHasta, k)
        if (animacionFoco.t >= 1) animacionFoco = null
        pedirRender()
      }
      if (controles.update()) pedirRender() // inercia de la órbita
    }
    const ahora = performance.now()
    const pin = resaltado.getObjectByName('pin')
    if (pin && ahora < pinHasta + 300) { pin.position.y = pin.userData.base + (ahora < pinHasta ? Math.sin(ahora / 250) * 5 : 0); pedirRender() }
    if (escalaPendiente !== null && !sucio && ahora - (cuadros.at(-1) ?? 0) > 250) {
      renderer.setPixelRatio(escalaPendiente)
      escalaPendiente = null
      auto = { ...auto, ultimoCambio: ahora }
      cuadros.length = 0
      ajustarTamano()
    }
    if (!sucio) return
    sucio = false
    renderer.render(escena, camaraActiva())
    ultimaInfo = { llamadas: renderer.info.render.calls, triangulos: renderer.info.render.triangles }
    cuadros.push(ahora)
    if (cuadros.length > 90) cuadros.shift()
    // Automática: cada segundo de movimiento continuo se mide el cuadro típico y se ajusta la resolución con calma.
    if (calidad === 'auto' && escalaPendiente === null) {
      const seguidos = intervalosActivos(ahora - 1000)
      if (seguidos.length >= 20) {
        const ordenados = [...seguidos].sort((a, b) => a - b), p75 = ordenados[Math.floor(ordenados.length * 0.75)]
        const nuevo = ajustarEscalaAuto(auto, escalaMaxima('auto', dpr()), p75, ahora)
        if (nuevo.escala !== auto.escala) escalaPendiente = nuevo.escala
        if (nuevo !== auto) cuadros.length = 0 // ventana nueva tras cada decisión
        auto = nuevo
      }
    }
  })
  /** Intervalos entre cuadros dibujados seguidos (ignora pausas de reposo). */
  function intervalosActivos(desde: number) {
    const r: number[] = []
    for (let i = 1; i < cuadros.length; i++) if (cuadros[i - 1] >= desde && cuadros[i] - cuadros[i - 1] < 100) r.push(cuadros[i] - cuadros[i - 1])
    return r
  }

  return {
    modo: fijarModo,
    enfocar,
    general: () => {
      animacionFoco = { desde: camaraAerea.position.clone(), hasta: posicionGeneral.clone(), objetivoDesde: controles.target.clone(), objetivoHasta: centro.clone(), t: 0 }
      pedirRender()
    },
    caminarA: (objetoId) => {
      const m = d.muebles.find((x) => x.id === objetoId)
      if (!m) return false
      // Sólo a un lugar transitable, dentro del local y conectado caminando con donde está la persona (nunca a través de una pared).
      malla ??= crearMallaNavegacion(d, segmentos)
      const contienen = m.tipo === 'VOLUMEN' ? d.muebles.filter((x) => x.tipo === 'MUEBLE' && contieneVolumen(x, m)).sort((a, b) => a.ancho * a.profundo * a.alto - b.ancho * b.profundo * b.alto) : []
      const base = contienen[0] ?? m
      const estorban = d.muebles.filter((x) => x.tipo === 'MUEBLE' && x.id !== m.id && !contienen.includes(x))
      const punto = puntoCaminar(malla, zonaAlcanzable(malla, jugador.x, jugador.y), m, base, d.paredes, estorban, base.tipo === 'MUEBLE' ? frenteMueble(base) : undefined)
      if (!punto) return false
      animacionMirada = null
      jugador.x = punto.x; jugador.y = punto.y; jugador.yaw = punto.yaw; jugador.pitch = punto.pitch
      resaltar(objetoId)
      fijarModo('recorrido')
      return true
    },
    marcadores: (lista) => {
      // Geometría y materiales compartidos: el panel se recarga tras cada cambio y antes se creaban (sin liberar) en cada recarga.
      grupoMarcadores.clear()
      for (const m of lista) {
        const esfera = new THREE.Mesh(geoMarcador, m.destacado ? matDestacado : matMarcador)
        esfera.scale.setScalar(m.destacado ? 1.4 : 1)
        esfera.position.set(...m.punto)
        grupoMarcadores.add(esfera)
      }
      pedirRender()
    },
    contornos: (lista) => {
      // Cada contorno es dos objetos: wireframe punteado (visible) + caja transparente (clicable). Materiales compartidos; se liberan las geometrías de la pasada anterior.
      for (const hijo of grupoContornos.children) (hijo as THREE.Mesh | THREE.LineSegments).geometry?.dispose?.()
      grupoContornos.clear()
      for (const c of lista) {
        const { ancho, alto, profundo, x, y, elevacion, angulo } = c.caja
        const caja = new THREE.BoxGeometry(ancho, alto, profundo)
        const wire = new THREE.LineSegments(new THREE.EdgesGeometry(caja), c.destacado ? matContornoDestacado : matContorno)
        wire.computeLineDistances()
        wire.position.set(x, elevacion + alto / 2, y)
        wire.rotation.y = -angulo
        wire.userData = { ubicaciones: c.ubicaciones, contorno: true }
        grupoContornos.add(wire)
        const pick = new THREE.Mesh(caja, matContornoPick)
        pick.position.copy(wire.position)
        pick.rotation.y = wire.rotation.y
        pick.userData = { ubicaciones: c.ubicaciones, contornoPick: true }
        grupoContornos.add(pick)
      }
      pedirRender()
    },
    mover: (adelante, lateral) => { entrada.adelante = adelante; entrada.lateral = lateral },
    girar,
    calidad: (nueva) => {
      calidad = nueva
      escalaPendiente = null // elegida a mano: se aplica ya
      auto = { ...auto, escala: escalaInicial(nueva, dpr(), nav.hardwareConcurrency, nav.deviceMemory), ultimoCambio: performance.now(), buenas: 0, cuadroAntes: null, bajarBloqueado: false }
      renderer.setPixelRatio(auto.escala); ajustarTamano(); cuadros.length = 0
    },
    estadisticas: () => {
      const ahora = performance.now(), seguidos = intervalosActivos(ahora - 1000)
      const cuadroMs = seguidos.length >= 5 && ahora - (cuadros.at(-1) ?? 0) < 250 ? seguidos.reduce((a, b) => a + b, 0) / seguidos.length : null
      return { fps: cuadroMs ? 1000 / cuadroMs : null, cuadroMs, ...ultimaInfo, calidad, escala: renderer.getPixelRatio() }
    },
    destruir: () => {
      destruido = true
      abortar.abort()
      renderer.setAnimationLoop(null)
      observador.disconnect()
      renderer.domElement.removeEventListener('pointerdown', alPresionar)
      window.removeEventListener('pointermove', alMover)
      window.removeEventListener('pointerup', alSoltar)
      window.removeEventListener('keydown', alTecla)
      window.removeEventListener('keyup', alSoltarTecla)
      window.removeEventListener('blur', alPerderFoco)
      controles.dispose()
      escena.traverse((obj) => {
        const malla = obj as THREE.Mesh
        malla.geometry?.dispose?.()
        for (const mat of malla.material ? (Array.isArray(malla.material) ? malla.material : [malla.material]) : []) mat.dispose()
      })
      geoMarcador.dispose(); matMarcador.dispose(); matDestacado.dispose(); geoVolumen.dispose(); matVolumen.dispose()
      matContorno.dispose(); matContornoDestacado.dispose(); matContornoPick.dispose()
      renderer.dispose()
      renderer.forceContextLoss() // libera la GPU de inmediato (los teléfonos permiten pocos contextos WebGL)
      renderer.domElement.remove()
    },
  }
}
