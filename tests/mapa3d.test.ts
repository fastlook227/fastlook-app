// FAST LOOK 3D · visor: colocación del modelo real (fastlookmodel1COMPARTIMIENTOS.sh3d convertido), paredes con puertas, colisiones y cámaras.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import type { DistribucionMapa } from '../utils/mapa3d.ts'

const RAIZ = fileURLToPath(new URL('../', import.meta.url))
// El código de la app importa sin extensión (@/… o ../../utils/…); Node necesita la ruta exacta del .ts.
registerHooks({
  resolve(especificador, contexto, siguiente) {
    const base = especificador.startsWith('@/') ? join(RAIZ, especificador.slice(2))
      : especificador.startsWith('.') && contexto.parentURL?.startsWith('file:') && !/\.[cm]?[jt]sx?$/.test(especificador) ? join(dirname(fileURLToPath(contexto.parentURL)), especificador) : null
    const archivo = base && ['.ts', '.tsx'].map((ext) => base + ext).find((ruta) => existsSync(ruta))
    return archivo ? { url: pathToFileURL(archivo).href, shortCircuit: true } : siguiente(especificador, contexto)
  },
})
// @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
const M = await import('../utils/mapa3d.ts')
const CARPETA = join(RAIZ, 'mapa-3d/fastlook')
const D = JSON.parse(readFileSync(join(CARPETA, 'distribucion.json'), 'utf8')) as DistribucionMapa
const puertas = D.muebles.filter((m) => m.tipo === 'PUERTA')
const segmentos = M.obstaculos(D)

test('distribución convertida: 188 piezas (127 compartimentos), 14 paredes, 3 puertas y todos los modelos presentes', () => {
  assert.equal(D.unidades, 'cm')
  assert.equal(D.muebles.length, 188)
  assert.equal(D.muebles.filter((m) => m.tipo === 'VOLUMEN').length, 127)
  assert.equal(D.paredes.length, 14)
  assert.equal(puertas.length, 3)
  for (const m of D.muebles) {
    assert.ok(m.modelo ? existsSync(join(CARPETA, m.modelo)) : m.tipo === 'VOLUMEN' || m.tipo === 'GRUPO', `falta ${m.modelo} de ${m.nombre}`)
    assert.ok(m.ancho > 0 && m.profundo > 0 && m.alto > 0, m.nombre)
  }
})

test('paredes: cada puerta abre un hueco con dintel en exactamente una pared', () => {
  let huecos = 0
  for (const p of D.paredes) {
    const tramos = M.tramosPared(p, puertas)
    const dinteles = tramos.filter((t) => t.base > 0)
    huecos += dinteles.length
    for (const d of dinteles) assert.ok(d.tope === p.alto && d.base < p.alto, 'el dintel llega al techo')
    const largo = Math.hypot(p.x2 - p.x1, p.y2 - p.y1)
    for (const t of tramos) assert.ok(t.desde >= -0.01 && t.hasta <= largo + 0.01 && t.hasta > t.desde)
  }
  assert.equal(huecos, puertas.length)
})

test('recorrido: el inicio queda dentro y libre; se puede llegar al frente de cada mueble de piso', () => {
  const l = M.limitesDistribucion(D)
  const inicio = M.puntoInicio(D, segmentos)
  assert.ok(inicio.x > l.minX && inicio.x < l.maxX && inicio.y > l.minY && inicio.y < l.maxY, 'dentro del establecimiento')
  assert.ok(M.posicionLibre(inicio.x, inicio.y, segmentos))
  let alcanzables = 0
  for (const m of D.muebles.filter((x) => x.tipo === 'MUEBLE' && x.elevacion < M.ALTURA_LIBRE)) {
    const p = M.puntoFrenteA(m, segmentos)
    if (p) { alcanzables++; assert.ok(M.posicionLibre(p.x, p.y, segmentos), m.nombre) }
  }
  assert.ok(alcanzables >= 30, `muebles con frente libre: ${alcanzables}`)
})

test('colisiones: no se atraviesa una pared; se desliza a lo largo de ella', () => {
  const seg: [number, number, number, number][] = [[0, 0, 0, 100]]
  const [x1] = M.moverConColision(40, 50, -100, 0, seg)
  assert.ok(x1 >= M.RADIO_PERSONA, 'se detiene antes de la pared')
  const [x2, y2] = M.moverConColision(30, 50, -20, 15, seg)
  assert.ok(x2 >= M.RADIO_PERSONA && Math.abs(y2 - 65) < 1e-9, 'conserva el avance paralelo')
})

test('cámara: el yaw de Sweet Home 3D se traduce a la misma dirección de vista', () => {
  for (const yaw of [0, Math.PI / 2, -0.7, 2.5]) {
    const [dx, dz] = M.direccionYaw(yaw)
    const r = M.rotacionDesdeYaw(yaw)
    // three.js mira hacia -Z local; girado r alrededor de Y queda (-sin r, -cos r).
    assert.ok(Math.abs(-Math.sin(r) - dx) < 1e-9 && Math.abs(-Math.cos(r) - dz) < 1e-9, `yaw ${yaw}`)
  }
})

test('three.js: cada modelo real colocado ocupa la huella y la altura que marca Sweet Home 3D', async () => {
  // @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
  const motor = await import('../components/mapa3d/motorMapa3D.ts')
  const THREE = await import('three')
  const cache = new Map<string, Awaited<ReturnType<typeof motor.leerModelo>>>()
  for (const m of D.muebles) {
    if (!m.modelo) continue
    if (!cache.has(m.modelo)) {
      const dir = join(CARPETA, dirname(m.modelo))
      cache.set(m.modelo, await motor.leerModelo(readFileSync(join(CARPETA, m.modelo), 'utf8'), async (mtl: string) => existsSync(join(dir, mtl)) ? readFileSync(join(dir, mtl), 'utf8') : null))
    }
    const { objeto, caja } = cache.get(m.modelo)!
    // El visor coloca el modelo ya fusionado por material: debe ocupar exactamente lo mismo.
    const pieza = motor.colocarMueble(motor.fusionarPorMaterial(objeto.clone(true)), caja, m)
    pieza.updateMatrixWorld(true)
    const mundo = new THREE.Box3().setFromObject(pieza)
    assert.ok(Math.abs(mundo.min.y - m.elevacion) < 0.5 && Math.abs(mundo.max.y - (m.elevacion + m.alto)) < 0.5, `${m.nombre}: altura`)
    // La caja alineada a ejes del mueble girado contiene las esquinas del plano y no las rebasa.
    const xs = M.esquinasMueble(m).map(([x]) => x), ys = M.esquinasMueble(m).map(([, y]) => y)
    for (const [a, b] of [[mundo.min.x, Math.min(...xs)], [mundo.max.x, Math.max(...xs)], [mundo.min.z, Math.min(...ys)], [mundo.max.z, Math.max(...ys)]])
      assert.ok(Math.abs(a - b) < 1, `${m.nombre}: huella ${a.toFixed(1)} vs ${b.toFixed(1)}`)
  }
})

test('modelo protegido: fuera de public/, ruta con sesión, lista blanca de archivos e incluido en la función de Vercel', () => {
  assert.ok(!existsSync(join(RAIZ, 'public/mapa-3d')), 'nada del modelo en public/')
  for (const ok of ['distribucion.json', 'modelos/27/Guantes.obj', 'modelos/31/modelo.obj', 'modelos/1/Caja_Carton.mtl']) assert.ok(M.rutaArchivoMapaValida(ok), ok)
  for (const malo of ['../.env.local', 'modelos/../../package.json', 'modelos/1/x.js', '/etc/passwd', 'modelos/1/a b.obj', 'distribucion.json/..', '']) assert.ok(!M.rutaArchivoMapaValida(malo), malo)
  for (const m of D.muebles) if (m.modelo) assert.ok(M.rutaArchivoMapaValida(m.modelo), `${m.modelo} se puede servir`)
  const ruta = readFileSync(join(RAIZ, 'app/api/mapa-3d/[...ruta]/route.ts'), 'utf8')
  assert.ok(ruta.indexOf('await obtenerPerfilAutenticado(request)') < ruta.indexOf('readFile('), 'exige sesión antes de leer')
  assert.match(ruta, /rutaArchivoMapaValida\(ruta\)/)
  assert.match(ruta, /'Cache-Control': .*private/)
  assert.ok(readFileSync(join(RAIZ, 'next.config.ts'), 'utf8').includes(String.raw`'/api/mapa-3d/\\[\\.\\.\\.ruta\\]': ['./mapa-3d/fastlook/**/*']`), 'el modelo viaja en la función de Vercel')
  const mapa = readFileSync(join(RAIZ, 'components/mapa3d/MapaFastLook.tsx'), 'utf8')
  assert.match(mapa, /fetch\(`\$\{RUTA_MAPA_3D\}\/distribucion\.json`, \{ headers/, 'pide la distribución con la sesión')
  assert.match(readFileSync(join(RAIZ, 'components/mapa3d/motorMapa3D.ts'), 'utf8'), /cargarModelo\(o\.ruta, ruta, abortar\.signal, o\.encabezados\)/)
})

test('mapa ligero: los muebles decorativos pesados se quitaron del modelo y ninguno vuelve; Cascos Lite sigue en el conversor', () => {
  // El dueño los eliminó en Sweet Home 3D para aligerar el render (dic-2026); sus ubicaciones en Supabase no se tocan.
  for (const n of ['FastLook_Cascos', 'FastLook_Guantes', 'FastLook_Accesorios', 'FastLook_Esquinera_Aceites', 'TV Plana']) assert.ok(!D.muebles.some((m) => m.nombre === n), n)
  const pesos = D.muebles.filter((m) => m.modelo).map((m) => readFileSync(join(CARPETA, m.modelo!)).length)
  assert.ok(Math.max(...pesos) < 1_100_000, 'ningún modelo pasa de ~1 MB')
  assert.ok(new Set(D.muebles.map((m) => m.modelo).filter(Boolean)).size <= 16)
  // Si FastLook_Cascos vuelve al plano, el conversor pone el ligero; regenerar no borra ATRIBUCIONES.md.
  const script = readFileSync(join(RAIZ, 'scripts/preparar_mapa_3d.py'), 'utf8')
  assert.match(script, /SUSTITUCIONES = \{'FastLook_Cascos': RAIZ \/ 'mapa-fastlook' \/ 'FastLook_Cascos_Lite.zip'\}/)
  assert.doesNotMatch(script, /shutil\.rmtree\(DESTINO\)/)
  assert.ok(existsSync(join(CARPETA, 'ATRIBUCIONES.md')))
})

test('fusión por material: mismos triángulos y misma caja, una malla por material', async () => {
  // @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
  const motor = await import('../components/mapa3d/motorMapa3D.ts')
  const THREE = await import('three')
  const conteo = (o: import('three').Object3D) => { let tris = 0, mallas = 0, grupos = 0
    o.traverse((x) => { const m = x as import('three').Mesh; if (!m.isMesh) return; mallas++; grupos += Math.max(1, m.geometry.groups.length); tris += m.geometry.attributes.position.count / 3 })
    return { tris, mallas, grupos } }
  let antes = 0, despues = 0
  for (const ruta of new Set(D.muebles.flatMap((m) => m.modelo ? [m.modelo] : []))) {
    const dir = join(CARPETA, dirname(ruta))
    const { objeto, caja } = await motor.leerModelo(readFileSync(join(CARPETA, ruta), 'utf8'), async (mtl: string) => existsSync(join(dir, mtl)) ? readFileSync(join(dir, mtl), 'utf8') : null)
    const o = conteo(objeto)
    const fusionado = motor.fusionarPorMaterial(objeto)
    const f = conteo(fusionado)
    assert.equal(f.tris, o.tris, `${ruta}: triángulos`)
    assert.ok(f.mallas <= o.grupos && f.grupos === f.mallas, `${ruta}: ${f.mallas} mallas de ${o.grupos} grupos`)
    const c = new THREE.Box3().setFromObject(fusionado)
    assert.ok(c.min.distanceTo(caja.min) < 1e-6 && c.max.distanceTo(caja.max) < 1e-6, `${ruta}: caja`)
    antes += o.grupos * D.muebles.filter((m) => m.modelo === ruta).length; despues += f.mallas * D.muebles.filter((m) => m.modelo === ruta).length
  }
  assert.ok(despues * 10 < antes, `llamadas de dibujo de muebles: ${antes} → ${despues}`)
})

test('calidad: máximos por opción, arranque por capacidad y automática con histéresis', () => {
  assert.equal(M.escalaMaxima('alta', 3), 2); assert.equal(M.escalaMaxima('auto', 3), 1.5); assert.equal(M.escalaMaxima('equilibrada', 1), 1)
  assert.equal(M.escalaMaxima('rendimiento', 3), 0.75); assert.equal(M.escalaMaxima('alta', 1), 1)
  assert.equal(M.escalaInicial('auto', 3, 8, 8), 1.5, 'equipo capaz')
  assert.equal(M.escalaInicial('auto', 3, 4, 2), 0.85, 'equipo modesto, aunque su pantalla sea densa')
  assert.equal(M.escalaInicial('auto', 1, 8, 8), 1, 'nunca más que la pantalla')
  assert.equal(M.escalaInicial('alta', 3, 2, 1), 2, 'elegida a mano: se respeta')
  const base: import('../utils/mapa3d.ts').EstadoAuto = { escala: 1.5, ultimoCambio: 0, buenas: 0, cuadroAntes: null, bajarBloqueado: false }
  const baja = M.ajustarEscalaAuto(base, 1.5, 40, 10_000)
  assert.equal(baja.escala, 1.27); assert.equal(baja.cuadroAntes, 40)
  assert.equal(M.ajustarEscalaAuto(baja, 1.5, 40, 11_000), baja, 'espera 2 s entre cambios')
  assert.equal(M.ajustarEscalaAuto(baja, 1.5, 25, 12_500).escala, 1.27, 'bajar sirvió y 25 ms está dentro de la banda: se queda')
  const inutil = M.ajustarEscalaAuto(baja, 1.5, 39, 12_500)
  assert.ok(inutil.escala >= 1.5 && inutil.bajarBloqueado, 'bajar no mejoró (pantalla a 30 Hz): regresa y deja de bajar')
  assert.equal(M.ajustarEscalaAuto(inutil, 1.5, 45, 20_000).escala, inutil.escala)
  assert.equal(M.ajustarEscalaAuto({ ...base, escala: 1 }, 1.5, 22, 10_000).escala, 1, 'entre 18 y 28 ms no cambia')
  let e = { ...base, escala: 1 }
  for (let i = 0; i < 3; i++) e = M.ajustarEscalaAuto(e, 1.5, 12, 10_000 + i)
  assert.equal(e.escala, 1.1, 'sube 10 % tras tres ventanas buenas')
  assert.equal(M.ajustarEscalaAuto({ ...base, escala: 0.6 }, 1.5, 90, 10_000).escala, 0.6, 'no baja del mínimo')
  for (const v of ['auto', 'alta', 'equilibrada', 'rendimiento']) assert.ok(M.esCalidadMapa(v))
  assert.ok(!M.esCalidadMapa('baja') && !M.esCalidadMapa(null))
  // Sin controles: el motor siempre arranca en automática (ajusta la resolución solo); ni selector de calidad ni diagnóstico en pantalla.
  const visor = readFileSync(join(RAIZ, 'components/mapa3d/VisorMapa3D.tsx'), 'utf8'), mapa = readFileSync(join(RAIZ, 'components/mapa3d/MapaFastLook.tsx'), 'utf8')
  assert.match(visor, /\}, \[distribucion, encabezados\]\)/, 'el motor no se recrea')
  assert.match(visor, /calidad: 'auto',/)
  for (const t of [visor, mapa]) assert.doesNotMatch(t, /Diagn[oó]stico|CALIDADES_MAPA|fl-mapa-calidad|localStorage/)
  const motor = readFileSync(join(RAIZ, 'components/mapa3d/motorMapa3D.ts'), 'utf8')
  assert.match(motor, /if \(calidad === 'auto' && escalaPendiente === null\)/, 'la automática sigue ajustando')
})

test('volumen de selección: sólo gana el toque dentro de su propio mueble (no a través de paredes)', async () => {
  const { contieneVolumen } = M
  // Vitrina girada 90°: su ancho corre a lo largo de y (como V1 en el modelo real).
  const vitrina = { x: 1152.4, y: 510.8, elevacion: 0, angulo: Math.PI / 2, ancho: 300, profundo: 47, alto: 100 }
  const caja = (x: number, y: number, elevacion = 52) => ({ x, y, elevacion, angulo: Math.PI / 2, ancho: 140, profundo: 44, alto: 44 })
  assert.ok(contieneVolumen(vitrina, caja(1152.4, 435.8)))
  assert.ok(contieneVolumen(vitrina, caja(1152.4, 585.8, 4)))
  assert.ok(!contieneVolumen(vitrina, caja(1245, 510.8)), 'fuera de la vitrina girada')
  assert.ok(!contieneVolumen(vitrina, caja(1152.4, 510.8, 120)), 'por encima')
  const motor = readFileSync(join(RAIZ, 'components/mapa3d/motorMapa3D.ts'), 'utf8')
  assert.match(motor, /primero === enVolumen \|\| contieneVolumen\(primero, enVolumen\)/)
  assert.doesNotMatch(motor, /distance < 150/)
})

test('enfoque: la cámara busca un punto con vista libre (sin paredes ni muebles en medio)', () => {
  const { segmentoCruzaCaja, vistaLibre, posicionFoco } = M
  const caja = { x: 0, y: 0, elevacion: 0, angulo: Math.PI / 4, ancho: 100, profundo: 40, alto: 100 }
  assert.ok(segmentoCruzaCaja([-200, 0, 50], [200, 0, 50], caja))
  assert.ok(!segmentoCruzaCaja([-200, 0, 150], [200, 0, 150], caja), 'pasa por encima')
  assert.ok(!segmentoCruzaCaja([-200, 200, 50], [200, 200, 50], caja), 'pasa al lado')
  const pared = { x1: 100, y1: -500, x2: 100, y2: 500, alto: 250 }
  assert.ok(!vistaLibre([0, 0, 50], [300, 0, 100], [pared], []))
  assert.ok(vistaLibre([0, 0, 50], [150, 0, 600], [pared], []), 'por encima de la pared')
  // La cámara viene del otro lado de la pared: el foco no puede quedar detrás de ella.
  const objetivo: [number, number, number] = [0, 0, 50]
  const p = posicionFoco(objetivo, [400, 0, 120], 250, [pared], [{ ...caja, x: -150 }])
  assert.ok(vistaLibre(objetivo, p, [pared], [{ ...caja, x: -150 }]))
  assert.ok(Math.abs(Math.hypot(p[0] - objetivo[0], p[1] - objetivo[1], p[2] - objetivo[2]) - 250) < 2)
  const motor = readFileSync(join(RAIZ, 'components/mapa3d/motorMapa3D.ts'), 'utf8')
  assert.match(motor, /posicionFoco\(/); assert.match(motor, /mueble\?\.tipo === 'VOLUMEN'\) \{ if \(modo === 'aerea'\) enfocar/)
  assert.equal(M.nombreMueble('FL_COMPARTIMENTO'), 'Compartimento')
})

test('enfoque de un compartimento: la cámara queda del lado del frente de su mueble', () => {
  // Vitrina V1 girada 90°: su frente mira hacia −x (ahí están las cajas y el mostrador de vidrio).
  const [fx, fy] = M.frenteMueble({ angulo: Math.PI / 2 })
  assert.ok(fx < -0.99 && Math.abs(fy) < 1e-6)
  assert.deepEqual(M.frenteMueble({ angulo: 0 }).map((v: number) => Math.round(v) + 0), [0, 1])
  const objetivo: [number, number, number] = [1139, 509, 52]
  // La cámara venía desde atrás (+x): aun así termina enfrente (x menor que el objetivo).
  const p = M.posicionFoco(objetivo, [1600, 509, 300], 220, [], [], [fx, fy])
  assert.ok(p[0] < objetivo[0])
})

test('enfoque de cajas apiladas en un carrito pegado a la pared por su frente: se ve sin otra caja ni la pared en medio', () => {
  // Caso real (Carrito_CT1): frente hacia −x con una pared a 8 cm; tres cajas apiladas que se tocan.
  const caja = (elevacion: number) => ({ x: 857, y: 256, elevacion, angulo: 0, ancho: 15, profundo: 15, alto: 15 })
  const pared = { x1: 829.65, y1: 92, x2: 829.65, y2: 842, alto: 250 }
  const objetivo: [number, number, number] = [857, 256, 32.5]
  const otras = [caja(40), caja(70)]
  const p = M.posicionFoco(objetivo, [857, 556, 400], 220, [pared], otras, M.frenteMueble({ angulo: Math.PI / 2 }))
  assert.ok(M.vistaLibre(objetivo, p, [pared], otras))
  assert.ok(p[2] < 200, 'no termina mirando desde arriba a través de la caja de encima')
})

// ---------- «Caminar aquí» y caminata rápida ----------
type Pared = DistribucionMapa['paredes'][number]
type Mueble = DistribucionMapa['muebles'][number]
let nPared = 0
const pared = (x1: number, y1: number, x2: number, y2: number): Pared => ({ id: `w${nPared++}`, x1, y1, x2, y2, alto: 250, grosor: 10 }) as Pared
const pieza = (id: string, tipo: 'MUEBLE' | 'VOLUMEN', x: number, y: number, ancho: number, profundo: number, elevacion: number, alto: number, angulo = 0): Mueble =>
  ({ id, nombre: id, catalogo: null, tipo, modelo: null, x, y, elevacion, angulo, ancho, profundo, alto, espejo: false, color: null }) as Mueble
/** Prepara lo mismo que el motor (malla + zona alcanzable desde quien camina) y devuelve el punto para un objeto. */
function caminar(d: Pick<DistribucionMapa, 'paredes' | 'muebles'>, desde: [number, number], objetoId: string) {
  const seg = M.obstaculos(d), malla = M.crearMallaNavegacion(d, seg), m = d.muebles.find((x) => x.id === objetoId)!
  const contienen = m.tipo === 'VOLUMEN' ? d.muebles.filter((x) => x.tipo === 'MUEBLE' && M.contieneVolumen(x, m)) : []
  const base = contienen[0] ?? m, estorban = d.muebles.filter((x) => x.tipo === 'MUEBLE' && x.id !== m.id && !contienen.includes(x))
  const alcanzable = M.zonaAlcanzable(malla, ...desde)
  const p = M.puntoCaminar(malla, alcanzable, m, base, d.paredes, estorban, base.tipo === 'MUEBLE' ? M.frenteMueble(base) : undefined)
  return { p, seg, malla, alcanzable, m }
}
const celdaDe = (n: { x0: number; y0: number; celda: number; columnas: number }, x: number, y: number) => Math.floor((y - n.y0) / n.celda) * n.columnas + Math.floor((x - n.x0) / n.celda)

// Local sintético: A (0–400) ─puerta de 100 cm─ B (400–600) │ C (600–800) cerrado, sin puerta.
const LOCAL = {
  paredes: [pared(0, 0, 800, 0), pared(800, 0, 800, 400), pared(800, 400, 0, 400), pared(0, 400, 0, 0),
    pared(400, 0, 400, 150), pared(400, 250, 400, 400), pared(600, 0, 600, 400)],
  muebles: [
    // Estante pegado a la pared de arriba de B, frente hacia +y; compartimento abajo y otro a 2 m.
    pieza('estante', 'MUEBLE', 500, 25, 120, 40, 0, 220), pieza('bajo', 'VOLUMEN', 500, 25, 30, 30, 5, 25), pieza('alto', 'VOLUMEN', 500, 25, 30, 30, 190, 25),
    pieza('en-c', 'MUEBLE', 700, 200, 60, 40, 0, 100), pieza('caja-c', 'VOLUMEN', 700, 200, 20, 20, 20, 20),
  ],
}

test('caminar aquí: llega por la puerta a otra habitación, frente al mueble pegado a la pared, libre, dentro y mirando al compartimento', () => {
  for (const id of ['estante', 'bajo', 'alto']) {
    const { p, seg, malla, alcanzable } = caminar(LOCAL, [100, 200], id)
    assert.ok(p, id)
    assert.ok(p.x > 400 + M.RADIO_PERSONA && p.x < 600 - M.RADIO_PERSONA && p.y > 45 && p.y < 400, `${id}: dentro de B, enfrente del estante (${p.x}, ${p.y})`)
    assert.ok(M.posicionLibre(p.x, p.y, seg), `${id}: no cae dentro de un mueble ni de una pared`)
    assert.ok(alcanzable[celdaDe(malla, p.x, p.y)], `${id}: conectado caminando con quien camina`)
    assert.ok(M.vistaLibre([p.x, p.y, M.ALTURA_OJOS], [500, 25, 10], LOCAL.paredes, []), 'sin pared en medio')
    // Orientación: direccionYaw(yaw) apunta al objeto.
    const [fx, fy] = M.direccionYaw(p.yaw), dx = 500 - p.x, dy = 25 - p.y
    assert.ok((fx * dx + fy * dy) / Math.hypot(dx, dy) > 0.99, `${id}: mira hacia el objeto`)
  }
  assert.ok(caminar(LOCAL, [100, 200], 'alto').p!.pitch < 0, 'compartimento elevado: mira hacia arriba')
  assert.ok(caminar(LOCAL, [100, 200], 'bajo').p!.pitch > 0, 'compartimento bajo: mira hacia abajo')
})

test('caminar aquí: habitación cerrada sin puerta → no hay punto accesible (no se teletransporta a través de la pared)', () => {
  assert.equal(caminar(LOCAL, [100, 200], 'caja-c').p, null)
  assert.equal(caminar(LOCAL, [100, 200], 'en-c').p, null)
  // Desde dentro de C sí se llega; desde B no se llega a A si se tapa la puerta.
  assert.ok(caminar(LOCAL, [700, 330], 'caja-c').p)
  const sinPuerta = { ...LOCAL, paredes: [...LOCAL.paredes, pared(400, 140, 400, 260)] }
  assert.equal(caminar(sinPuerta, [100, 200], 'bajo').p, null)
  assert.equal(M.SIN_PUNTO_ACCESIBLE, 'No se encontró un punto accesible para caminar hasta esta ubicación')
  // Fuera del local nunca: ninguna celda transitable queda fuera del rectángulo de paredes.
  const { malla } = caminar(LOCAL, [100, 200], 'bajo')
  for (let k = 0; k < malla.libre.length; k++) if (malla.libre[k]) {
    const x = malla.x0 + (k % malla.columnas + 0.5) * malla.celda, y = malla.y0 + (Math.floor(k / malla.columnas) + 0.5) * malla.celda
    assert.ok(x > 0 && x < 800 && y > 0 && y < 400)
  }
})

test('caminar aquí: pasillo angosto — se cruza si cabe una persona; si no, no hay punto', () => {
  const pasillo = (ancho: number) => ({
    paredes: [pared(0, 0, 700, 0), pared(700, 0, 700, 400), pared(700, 400, 0, 400), pared(0, 400, 0, 0),
      pared(300, 0, 300, 200 - ancho / 2), pared(300, 200 + ancho / 2, 300, 400), pared(400, 0, 400, 200 - ancho / 2), pared(400, 200 + ancho / 2, 400, 400),
      pared(300, 200 - ancho / 2, 400, 200 - ancho / 2), pared(300, 200 + ancho / 2, 400, 200 + ancho / 2)],
    muebles: [pieza('mesa', 'MUEBLE', 640, 200, 60, 60, 0, 90)], // a más de 2.4 m de la boca del pasillo: hay que cruzarlo
  })
  const ancho = caminar(pasillo(70), [100, 200], 'mesa').p
  assert.ok(ancho && ancho.x > 400, 'pasillo de 70 cm (60 libres): se llega al otro cuarto')
  assert.equal(caminar(pasillo(40), [100, 200], 'mesa').p, null, 'pasillo de 40 cm (30 libres): una persona no cabe')
})

test('caminata rápida (ESPACIO): más rápida pero nunca atraviesa una pared, aun con cuadros lentos', () => {
  const motor = readFileSync(join(RAIZ, 'components/mapa3d/motorMapa3D.ts'), 'utf8')
  assert.match(motor, /const FACTOR_RAPIDO = 2\.5/)
  assert.match(motor, /paso = VELOCIDAD \* \(teclas\.has\('espacio'\) \? FACTOR_RAPIDO : 1\) \* dt/)
  assert.match(motor, /if \(esControl\(e\.target\)\) return\s+e\.preventDefault\(\)/, 'ESPACIO no desplaza la página, salvo en botones y campos')
  assert.match(motor, /e\.key === ' ' \? 'espacio'/); assert.doesNotMatch(motor, /shiftKey|'shift'/i, 'Shift ya no corre')
  assert.match(motor, /Math\.min\(reloj\.getDelta\(\), 0\.1\)/, 'cuadro más lento acotado a 0.1 s')
  const visor = readFileSync(join(RAIZ, 'components/mapa3d/VisorMapa3D.tsx'), 'utf8')
  assert.match(visor, /mantén ESPACIO: más rápido/); assert.doesNotMatch(visor, /Shift/)
  // 140 cm/s × 2.5 × 0.1 s = 35 cm por cuadro contra una pared de 7.5 cm (la más delgada del modelo).
  const seg = M.obstaculos({ paredes: [{ ...pared(200, -1e5, 200, 1e5), grosor: 7.5 }], muebles: [] })
  for (const angulo of [0, 0.3, -0.6, 1.2]) {
    let x = 100, y = 0
    for (let i = 0; i < 200; i++) [x, y] = M.moverConColision(x, y, Math.cos(angulo) * 35, Math.sin(angulo) * 35, seg)
    assert.ok(x < 200 - 3.75 - M.RADIO_PERSONA + 1e-6, `ángulo ${angulo}: se queda de su lado (x=${x})`)
  }
})

test('caminar aquí en el modelo real: TODOS los compartimentos y muebles tienen un punto accesible, libre, conectado y sin pared en medio', () => {
  const malla = M.crearMallaNavegacion(D, segmentos), inicio = M.puntoInicio(D, segmentos), alcanzable = M.zonaAlcanzable(malla, inicio.x, inicio.y)
  const objetos = D.muebles.filter((m) => m.tipo === 'VOLUMEN' || m.tipo === 'MUEBLE')
  assert.equal(objetos.filter((m) => m.tipo === 'VOLUMEN').length, 127)
  const sinPunto: string[] = []
  for (const m of objetos) {
    const contienen = m.tipo === 'VOLUMEN' ? D.muebles.filter((x) => x.tipo === 'MUEBLE' && M.contieneVolumen(x, m)).sort((a, b) => a.ancho * a.profundo * a.alto - b.ancho * b.profundo * b.alto) : []
    const base = contienen[0] ?? m, estorban = D.muebles.filter((x) => x.tipo === 'MUEBLE' && x.id !== m.id && !contienen.includes(x))
    const p = M.puntoCaminar(malla, alcanzable, m, base, D.paredes, estorban, base.tipo === 'MUEBLE' ? M.frenteMueble(base) : undefined)
    if (!p) { sinPunto.push(`${m.nombre} ${m.id}`); continue }
    assert.ok(M.posicionLibre(p.x, p.y, segmentos), m.id)
    assert.ok(alcanzable[celdaDe(malla, p.x, p.y)], m.id)
    assert.ok(M.vistaLibre([p.x, p.y, M.ALTURA_OJOS], [m.x, m.y, m.elevacion + m.alto / 2], D.paredes, []), `${m.id}: sin pared en medio`)
  }
  assert.deepEqual(sinPunto, [])
  const motor = readFileSync(join(RAIZ, 'components/mapa3d/motorMapa3D.ts'), 'utf8'), visor = readFileSync(join(RAIZ, 'components/mapa3d/VisorMapa3D.tsx'), 'utf8')
  assert.match(motor, /malla \?\?= crearMallaNavegacion\(d, segmentos\)/, 'la malla se calcula una vez, al primer uso')
  assert.match(motor, /if \(!punto\) return false/)
  assert.match(visor, /onAviso\(`\$\{SIN_PUNTO_ACCESIBLE\}\.`\)/, 'sin punto: aviso y la persona no se mueve')
})
