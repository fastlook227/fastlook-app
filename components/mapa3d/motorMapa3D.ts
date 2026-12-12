// FAST LOOK 3D · motor del visor (three.js, sin React). Lo monta VisorMapa3D y también el arnés de capturas de prueba.
// Reproduce la colocación de Sweet Home 3D: cada modelo se escala a su caja ancho × alto × profundo, se centra,
// se apoya en su elevación y gira -ángulo alrededor del eje vertical. Unidades: cm. Mundo: X = x del plano, Z = y del plano.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import {
  ALTURA_OJOS, direccionYaw, limitesDistribucion, moverConColision, obstaculos, puntoFrenteA, puntoInicio, rotacionDesdeYaw, tramosPared,
  type DistribucionMapa, type MuebleSh3d, type Segmento,
} from '../../utils/mapa3d'

export type ModoMapa = 'recorrido' | 'aerea'
export interface MarcadorMapa { id: string; punto: [number, number, number]; destacado?: boolean }
export interface OpcionesMotor {
  distribucion: DistribucionMapa
  ruta: string
  /** Encabezados para descargar los modelos (sesión: los archivos no son públicos). */
  encabezados?: HeadersInit
  calidad: 'alta' | 'baja'
  onProgreso?: (cargados: number, total: number) => void
  onListo?: (info: { inicioAjustado: boolean }) => void
  onSeleccion?: (mueble: MuebleSh3d | null, punto: [number, number, number] | null) => void
  onModo?: (modo: ModoMapa) => void
  onError?: (mensaje: string) => void
}
export interface MotorMapa {
  modo: (modo: ModoMapa) => void
  enfocar: (objetoId: string | null, punto?: [number, number, number] | null) => void
  caminarA: (objetoId: string) => boolean
  marcadores: (lista: MarcadorMapa[]) => void
  mover: (adelante: number, lateral: number) => void
  girar: (dx: number, dy: number) => void
  destruir: () => void
}

const VELOCIDAD = 140 // cm/s caminando; Shift duplica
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
  const renderer = new THREE.WebGLRenderer({ antialias: o.calidad === 'alta', powerPreference: 'high-performance', preserveDrawingBuffer: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, o.calidad === 'alta' ? 2 : 1))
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
  const inicio = puntoInicio(d, segmentos)
  const jugador = { x: inicio.x, y: inicio.y, yaw: inicio.yaw, pitch: 0.08 }

  const camaraRecorrido = new THREE.PerspectiveCamera(70, 1, 5, 20000)
  camaraRecorrido.rotation.order = 'YXZ'
  const camaraAerea = new THREE.PerspectiveCamera(50, 1, 10, 50000)
  const aerea = d.camaras.aerea
  camaraAerea.position.copy(aerea ? new THREE.Vector3(aerea.x, aerea.z, aerea.y) : centro.clone().add(new THREE.Vector3(0, 1200, 900)))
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
  let animacionFoco: { desde: THREE.Vector3; hasta: THREE.Vector3; objetivoDesde: THREE.Vector3; objetivoHasta: THREE.Vector3; t: number } | null = null

  const teclas = new Set<string>()
  const entrada = { adelante: 0, lateral: 0 }
  const reloj = new THREE.Clock()
  const abortar = new AbortController()
  let destruido = false

  const ajustarTamano = () => {
    const ancho = contenedor.clientWidth || 1, alto = contenedor.clientHeight || 1
    renderer.setSize(ancho, alto, false)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    for (const c of [camaraRecorrido, camaraAerea]) { c.aspect = ancho / alto; c.updateProjectionMatrix() }
  }
  const observador = new ResizeObserver(ajustarTamano)
  observador.observe(contenedor)
  ajustarTamano()

  const fijarModo = (nuevo: ModoMapa) => {
    modo = nuevo
    controles.enabled = modo === 'aerea'
    o.onModo?.(modo)
  }
  fijarModo('aerea')

  // ---------- carga de modelos (uno por archivo, clonado por pieza) ----------
  const rutas = [...new Set(d.muebles.map((m) => m.modelo))]
  let cargados = 0
  o.onProgreso?.(0, rutas.length)
  const modelos = new Map<string, Promise<{ objeto: THREE.Group; caja: THREE.Box3 }>>()
  for (const ruta of rutas) modelos.set(ruta, cargarModelo(o.ruta, ruta, abortar.signal, o.encabezados).then((r) => { cargados++; if (!destruido) o.onProgreso?.(cargados, rutas.length); return r }))
  Promise.all(d.muebles.map(async (m) => {
    const { objeto, caja } = await modelos.get(m.modelo)!
    if (destruido) return
    const pieza = colocarMueble(objeto, caja, m)
    piezas.set(m.id, pieza)
    raiz.add(pieza)
  })).then(() => { if (!destruido) o.onListo?.({ inicioAjustado: inicio.ajustado }) })
    .catch((e) => { if (!destruido && (e as Error).name !== 'AbortError') o.onError?.(e instanceof Error ? e.message : 'No se pudo cargar el modelo.') })

  // ---------- selección y resaltado ----------
  const rayo = new THREE.Raycaster()
  const puntero = new THREE.Vector2()
  const camaraActiva = () => modo === 'aerea' ? camaraAerea : camaraRecorrido
  const resaltar = (id: string | null, punto?: [number, number, number] | null) => {
    resaltado.clear()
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
    const tam = caja ? caja.getSize(new THREE.Vector3()).length() : 80
    const direccion = camaraAerea.position.clone().sub(controles.target).normalize()
    const distancia = Math.max(220, tam * 2.2)
    animacionFoco = { desde: camaraAerea.position.clone(), hasta: lugar.clone().add(direccion.multiplyScalar(distancia)), objetivoDesde: controles.target.clone(), objetivoHasta: lugar.clone(), t: 0 }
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
    const impacto = rayo.intersectObjects(raiz.children, true)[0]
    let nodo: THREE.Object3D | null = impacto?.object ?? null
    while (nodo && !nodo.userData.muebleId) nodo = nodo.parent
    const mueble = nodo ? d.muebles.find((m) => m.id === nodo!.userData.muebleId) ?? null : null
    const punto: [number, number, number] | null = impacto ? [impacto.point.x, impacto.point.y, impacto.point.z].map((n) => Math.round(n * 10) / 10) as [number, number, number] : null
    resaltar(mueble?.id ?? null)
    o.onSeleccion?.(mueble, punto)
  }
  const esCampo = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
  const alTecla = (e: KeyboardEvent) => {
    if (modo !== 'recorrido' || esCampo(e.target) || e.ctrlKey || e.altKey || e.metaKey) return
    const k = e.key.toLowerCase()
    if (['w', 'a', 's', 'd', 'q', 'e', 'r', 'f', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
      if (k.startsWith('arrow')) e.preventDefault()
      teclas.add(k)
    }
  }
  const alSoltarTecla = (e: KeyboardEvent) => teclas.delete(e.key.toLowerCase())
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
  }

  renderer.setAnimationLoop(() => {
    const dt = Math.min(reloj.getDelta(), 0.1)
    if (modo === 'recorrido') {
      const t = (k: string) => teclas.has(k) ? 1 : 0
      girar((t('arrowright') + t('e') - t('arrowleft') - t('q')) * GIRO * dt, (t('f') - t('r')) * GIRO * 0.6 * dt)
      const adelante = Math.max(-1, Math.min(1, entrada.adelante + t('w') + t('arrowup') - t('s') - t('arrowdown')))
      const lateral = Math.max(-1, Math.min(1, entrada.lateral + t('d') - t('a')))
      if (adelante || lateral) {
        const [fx, fy] = direccionYaw(jugador.yaw), paso = VELOCIDAD * (teclas.has('shift') ? 2 : 1) * dt
        // Derecha de quien mira hacia (fx, fy) con y hacia abajo: (-fy, fx).
        const [x, y] = moverConColision(jugador.x, jugador.y, (fx * adelante - fy * lateral) * paso, (fy * adelante + fx * lateral) * paso, segmentos)
        jugador.x = x; jugador.y = y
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
      }
      controles.update()
    }
    const pin = resaltado.getObjectByName('pin')
    if (pin) pin.position.y = pin.userData.base + Math.sin(performance.now() / 250) * 5
    renderer.render(escena, camaraActiva())
  })

  return {
    modo: fijarModo,
    enfocar,
    caminarA: (objetoId) => {
      const m = d.muebles.find((x) => x.id === objetoId)
      const punto = m ? puntoFrenteA(m, segmentos) : null
      if (!punto) return false
      jugador.x = punto.x; jugador.y = punto.y; jugador.yaw = punto.yaw; jugador.pitch = 0.15
      resaltar(objetoId)
      fijarModo('recorrido')
      return true
    },
    marcadores: (lista) => {
      grupoMarcadores.clear()
      for (const m of lista) {
        const esfera = new THREE.Mesh(new THREE.SphereGeometry(m.destacado ? 7 : 5, 16, 12), new THREE.MeshBasicMaterial({ color: m.destacado ? '#d60000' : '#101010' }))
        esfera.position.set(...m.punto)
        grupoMarcadores.add(esfera)
      }
    },
    mover: (adelante, lateral) => { entrada.adelante = adelante; entrada.lateral = lateral },
    girar,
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
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
