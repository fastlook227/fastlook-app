// FAST LOOK 3D · visor: colocación del modelo real (fastlookmodel1.sh3d convertido), paredes con puertas, colisiones y cámaras.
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

test('distribución convertida: 57 piezas, 14 paredes, 3 puertas y todos los modelos presentes', () => {
  assert.equal(D.unidades, 'cm')
  assert.equal(D.muebles.length, 57)
  assert.equal(D.paredes.length, 14)
  assert.equal(puertas.length, 3)
  for (const m of D.muebles) {
    assert.ok(existsSync(join(CARPETA, m.modelo)), `falta ${m.modelo} de ${m.nombre}`)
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
    if (!cache.has(m.modelo)) {
      const dir = join(CARPETA, dirname(m.modelo))
      cache.set(m.modelo, await motor.leerModelo(readFileSync(join(CARPETA, m.modelo), 'utf8'), async (mtl: string) => existsSync(join(dir, mtl)) ? readFileSync(join(dir, mtl), 'utf8') : null))
    }
    const { objeto, caja } = cache.get(m.modelo)!
    const pieza = motor.colocarMueble(objeto, caja, m)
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
  for (const m of D.muebles) assert.ok(M.rutaArchivoMapaValida(m.modelo), `${m.modelo} se puede servir`)
  const ruta = readFileSync(join(RAIZ, 'app/api/mapa-3d/[...ruta]/route.ts'), 'utf8')
  assert.ok(ruta.indexOf('await obtenerPerfilAutenticado(request)') < ruta.indexOf('readFile('), 'exige sesión antes de leer')
  assert.match(ruta, /rutaArchivoMapaValida\(ruta\)/)
  assert.match(ruta, /'Cache-Control': .*private/)
  assert.ok(readFileSync(join(RAIZ, 'next.config.ts'), 'utf8').includes(String.raw`'/api/mapa-3d/\\[\\.\\.\\.ruta\\]': ['./mapa-3d/fastlook/**/*']`), 'el modelo viaja en la función de Vercel')
  const mapa = readFileSync(join(RAIZ, 'components/mapa3d/MapaFastLook.tsx'), 'utf8')
  assert.match(mapa, /fetch\(`\$\{RUTA_MAPA_3D\}\/distribucion\.json`, \{ headers/, 'pide la distribución con la sesión')
  assert.match(readFileSync(join(RAIZ, 'components/mapa3d/motorMapa3D.ts'), 'utf8'), /cargarModelo\(o\.ruta, ruta, abortar\.signal, o\.encabezados\)/)
})
