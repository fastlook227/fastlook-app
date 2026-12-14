// FAST LOOK 3D · lógica del mapa independiente de three.js (probada en tests/mapa3d.test.ts).
// Unidades: centímetros, como Sweet Home 3D. Plano: x a la derecha, y hacia abajo. Mundo 3D: X = x, Z = y, Y = altura.

export interface CamaraSh3d { x: number; y: number; z: number; yaw: number; pitch: number; fieldOfView: number }
/**
 * MUEBLE y PUERTA se dibujan con su modelo. VOLUMEN = objeto invisible con código en Sweet Home 3D: caja de selección de un
 * compartimento, no se dibuja ni estorba al caminar. GRUPO = grupo de Sweet Home 3D: sólo referencia (su caja), no se dibuja.
 */
export interface MuebleSh3d {
  id: string; nombre: string; catalogo: string | null; tipo: 'MUEBLE' | 'PUERTA' | 'VOLUMEN' | 'GRUPO'; modelo: string | null
  x: number; y: number; elevacion: number; angulo: number; ancho: number; profundo: number; alto: number; espejo: boolean; color: string | null
  /** id del grupo de Sweet Home 3D que lo contiene. */
  grupo?: string | null
}
/** Lo que se puede tocar en el mapa para ver su ubicación. */
export const esSeleccionable = (m: Pick<MuebleSh3d, 'tipo'>) => m.tipo === 'MUEBLE' || m.tipo === 'VOLUMEN'
type Caja = Pick<MuebleSh3d, 'x' | 'y' | 'elevacion' | 'angulo' | 'ancho' | 'profundo' | 'alto'>
/** ¿El centro del volumen cae dentro de la caja (girada) del mueble? Así un compartimento sólo gana el toque a su propio mueble, nunca a través de una pared. */
export function contieneVolumen(m: Caja, v: Caja) {
  const dx = v.x - m.x, dy = v.y - m.y, c = Math.cos(-m.angulo), s = Math.sin(-m.angulo), z = v.elevacion + v.alto / 2
  return Math.abs(dx * c - dy * s) <= m.ancho / 2 + 1 && Math.abs(dx * s + dy * c) <= m.profundo / 2 + 1 && z >= m.elevacion - 1 && z <= m.elevacion + m.alto + 1
}
/** Punto en coordenadas del plano: x, y (planta) y z (altura), en cm. */
export type Punto3 = [number, number, number]
/** ¿El segmento a→b cruza la caja girada del mueble? (prueba de franjas en el sistema local de la caja). */
export function segmentoCruzaCaja(a: Punto3, b: Punto3, m: Caja) {
  const c = Math.cos(-m.angulo), s = Math.sin(-m.angulo)
  const local = (p: Punto3) => { const dx = p[0] - m.x, dy = p[1] - m.y; return [dx * c - dy * s, dx * s + dy * c, p[2] - m.elevacion] }
  const pa = local(a), pb = local(b), min = [-m.ancho / 2, -m.profundo / 2, 0], max = [m.ancho / 2, m.profundo / 2, m.alto]
  let t0 = 0, t1 = 1
  for (let k = 0; k < 3; k++) {
    const d = pb[k] - pa[k]
    if (Math.abs(d) < 1e-9) { if (pa[k] < min[k] || pa[k] > max[k]) return false; continue }
    let ta = (min[k] - pa[k]) / d, tb = (max[k] - pa[k]) / d
    if (ta > tb) [ta, tb] = [tb, ta]
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb)
    if (t0 > t1) return false
  }
  return true
}
/** Nada entre a y b: ni paredes (hasta su altura) ni las cajas de los muebles dados. */
export function vistaLibre(a: Punto3, b: Punto3, paredes: Pick<ParedSh3d, 'x1' | 'y1' | 'x2' | 'y2' | 'alto'>[], muebles: Caja[]) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  for (const p of paredes) {
    const ex = p.x2 - p.x1, ey = p.y2 - p.y1, den = dx * ey - dy * ex
    if (Math.abs(den) < 1e-9) continue
    const t = ((p.x1 - a[0]) * ey - (p.y1 - a[1]) * ex) / den, u = ((p.x1 - a[0]) * dy - (p.y1 - a[1]) * dx) / den
    if (t > 0 && t < 1 && u >= 0 && u <= 1 && a[2] + (b[2] - a[2]) * t < p.alto) return false
  }
  return !muebles.some((m) => segmentoCruzaCaja(a, b, m))
}
/**
 * Dónde poner la cámara aérea para ver `objetivo` sin paredes ni muebles en medio: prueba la dirección actual y luego gira y sube
 * poco a poco; si nada sirve, la pone encima (el modelo no tiene techo). `muebles` ya excluye el objetivo y lo que lo contiene.
 * `frente`: para un compartimento, la dirección (planta) del frente de su mueble; la cámara se queda de ese lado (no mira por la espalda del mueble).
 */
export function posicionFoco(objetivo: Punto3, desde: Punto3, distancia: number, paredes: Pick<ParedSh3d, 'x1' | 'y1' | 'x2' | 'y2' | 'alto'>[], muebles: Caja[], frente?: [number, number]): Punto3 {
  const yaw0 = frente ? Math.atan2(frente[1], frente[0]) : Math.atan2(desde[1] - objetivo[1], desde[0] - objetivo[0])
  const pitch0 = Math.min(1.45, Math.max(0.35, Math.atan2(desde[2] - objetivo[2], Math.hypot(desde[0] - objetivo[0], desde[1] - objetivo[1]))))
  // Al final, bajo: entre cajas apiladas que se tocan sólo se ve así.
  for (const pitch of [pitch0, Math.max(pitch0, 0.9), Math.max(pitch0, 1.25), 0.35]) {
    for (const giro of frente ? [0, 0.4, -0.4, 0.8, -0.8] : [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.2, -2.2, Math.PI]) {
      const p: Punto3 = [objetivo[0] + distancia * Math.cos(pitch) * Math.cos(yaw0 + giro), objetivo[1] + distancia * Math.cos(pitch) * Math.sin(yaw0 + giro), objetivo[2] + distancia * Math.sin(pitch)]
      if (vistaLibre(objetivo, p, paredes, muebles)) return p
    }
  }
  // Mueble pegado a la pared por su frente (o dibujado de espaldas): se busca por cualquier lado antes de mirar desde arriba.
  return frente ? posicionFoco(objetivo, desde, distancia, paredes, muebles) : [objetivo[0] + 1, objetivo[1], objetivo[2] + distancia]
}
/** Frente de un mueble en planta: Sweet Home 3D orienta los modelos con su frente hacia +y local (abajo en el plano). */
export const frenteMueble = (m: Pick<MuebleSh3d, 'angulo'>): [number, number] => [-Math.sin(m.angulo), Math.cos(m.angulo)]

export interface ParedSh3d { id: string; x1: number; y1: number; x2: number; y2: number; alto: number; grosor: number }
export interface DistribucionMapa {
  version: number; fuente: string; sha256: string; unidades: 'cm'; alto_paredes: number
  ambiente: { suelo: string; cielo: string }
  camaras: { observador: CamaraSh3d | null; aerea: CamaraSh3d | null }
  muebles: MuebleSh3d[]; paredes: ParedSh3d[]
}
/** Lo que guarda ubicaciones.referencia_3d (jsonb). Todo opcional salvo la versión. */
export interface Referencia3D { version: 1; objeto_id?: string; objeto_nombre?: string; punto?: [number, number, number] }

// Los archivos viven en mapa-3d/fastlook (fuera de public/) y sólo se entregan con sesión: app/api/mapa-3d.
export const RUTA_MAPA_3D = '/api/mapa-3d'
export const CARPETA_MAPA_3D = 'mapa-3d/fastlook'
/** Sólo estos archivos se entregan: nada de rutas arbitrarias. */
export const rutaArchivoMapaValida = (ruta: string) => ruta === 'distribucion.json' || /^modelos\/\d{1,4}\/[A-Za-z0-9_-]{1,80}\.(obj|mtl)$/.test(ruta)
export const ALTURA_OJOS = 160
export const RADIO_PERSONA = 22
/** Lo que empieza más arriba que esto no estorba al caminar (repisas y exhibidores colgados). */
export const ALTURA_LIBRE = 150

/** Nombre legible: «FastLook_Vitrina_Blanca_2_Puertas» → «Vitrina Blanca 2 Puertas». */
export const nombreMueble = (nombre: string) => nombre.includes('|')
  ? nombre.split('|').map((p) => p.trim()).filter(Boolean).join(' · ')
  : /^\s*FL_COMPARTIMENTO\s*$/i.test(nombre) ? 'Compartimento' : nombre.replace(/^FastLook_/i, '').replace(/_/g, ' ').trim()

export const esReferencia3D = (valor: unknown): valor is Referencia3D => {
  if (!valor || typeof valor !== 'object') return false
  const r = valor as Record<string, unknown>
  return r.version === 1 && (r.objeto_id === undefined || typeof r.objeto_id === 'string')
    && (r.punto === undefined || (Array.isArray(r.punto) && r.punto.length === 3 && r.punto.every((n) => typeof n === 'number' && Number.isFinite(n))))
}

/** Dirección de la mirada en el plano a partir del yaw de Sweet Home 3D (misma convención que su vista 3D). */
export const direccionYaw = (yaw: number): [number, number] => [-Math.sin(yaw), Math.cos(yaw)]
/** rotation.y de una cámara three.js (orden YXZ) equivalente al yaw de Sweet Home 3D. */
export const rotacionDesdeYaw = (yaw: number) => Math.PI - yaw

/** Las cuatro esquinas del mueble en el plano, respetando su rotación (sentido horario con y hacia abajo). */
export function esquinasMueble(m: Pick<MuebleSh3d, 'x' | 'y' | 'ancho' | 'profundo' | 'angulo'>): [number, number][] {
  const c = Math.cos(m.angulo), s = Math.sin(m.angulo), w = m.ancho / 2, d = m.profundo / 2
  return ([[-w, -d], [w, -d], [w, d], [-w, d]] as const).map(([px, py]) => [m.x + px * c - py * s, m.y + px * s + py * c])
}

export interface Limites { minX: number; maxX: number; minY: number; maxY: number }
export function limitesDistribucion(d: Pick<DistribucionMapa, 'muebles' | 'paredes'>): Limites {
  const xs: number[] = [], ys: number[] = []
  for (const p of d.paredes) { xs.push(p.x1, p.x2); ys.push(p.y1, p.y2) }
  for (const m of d.muebles) for (const [x, y] of esquinasMueble(m)) { xs.push(x); ys.push(y) }
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
}

export interface TramoPared { desde: number; hasta: number; base: number; tope: number }
/**
 * Parte cada pared alrededor de las puertas alineadas con ella: hueco hasta la altura de la puerta y dintel encima.
 * Devuelve tramos medidos a lo largo de la pared desde (x1, y1).
 */
export function tramosPared(pared: ParedSh3d, puertas: Pick<MuebleSh3d, 'x' | 'y' | 'ancho' | 'profundo' | 'alto' | 'angulo'>[]): TramoPared[] {
  const dx = pared.x2 - pared.x1, dy = pared.y2 - pared.y1, largo = Math.hypot(dx, dy)
  if (largo < 0.01) return []
  const ux = dx / largo, uy = dy / largo
  const huecos = puertas.flatMap((p) => {
    const rx = p.x - pared.x1, ry = p.y - pared.y1
    const t = rx * ux + ry * uy, separacion = Math.abs(rx * uy - ry * ux)
    const alineada = Math.abs(Math.cos(p.angulo) * ux + Math.sin(p.angulo) * uy) > 0.98
    if (!alineada || separacion > pared.grosor / 2 + p.profundo || t < -p.ancho / 2 || t > largo + p.ancho / 2) return []
    return [{ desde: Math.max(0, t - p.ancho / 2), hasta: Math.min(largo, t + p.ancho / 2), alto: Math.min(p.alto, pared.alto) }]
  }).sort((a, b) => a.desde - b.desde)
  const tramos: TramoPared[] = []
  let cursor = 0
  for (const h of huecos) {
    if (h.desde > cursor) tramos.push({ desde: cursor, hasta: h.desde, base: 0, tope: pared.alto })
    if (h.alto < pared.alto) tramos.push({ desde: h.desde, hasta: h.hasta, base: h.alto, tope: pared.alto })
    cursor = Math.max(cursor, h.hasta)
  }
  if (cursor < largo) tramos.push({ desde: cursor, hasta: largo, base: 0, tope: pared.alto })
  return tramos
}

export type Segmento = [number, number, number, number]
/** Obstáculos al caminar: tramos de pared que llegan al piso y el contorno de cada mueble que empieza por debajo de ALTURA_LIBRE. */
export function obstaculos(d: Pick<DistribucionMapa, 'muebles' | 'paredes'>): Segmento[] {
  const puertas = d.muebles.filter((m) => m.tipo === 'PUERTA')
  const segmentos: Segmento[] = []
  for (const pared of d.paredes) {
    const largo = Math.hypot(pared.x2 - pared.x1, pared.y2 - pared.y1)
    if (largo < 0.01) continue
    const ux = (pared.x2 - pared.x1) / largo, uy = (pared.y2 - pared.y1) / largo, nx = -uy * pared.grosor / 2, ny = ux * pared.grosor / 2
    for (const t of tramosPared(pared, puertas)) {
      if (t.base >= ALTURA_LIBRE) continue
      const ax = pared.x1 + ux * t.desde, ay = pared.y1 + uy * t.desde, bx = pared.x1 + ux * t.hasta, by = pared.y1 + uy * t.hasta
      segmentos.push([ax + nx, ay + ny, bx + nx, by + ny], [ax - nx, ay - ny, bx - nx, by - ny], [ax + nx, ay + ny, ax - nx, ay - ny], [bx + nx, by + ny, bx - nx, by - ny])
    }
  }
  for (const m of d.muebles) {
    if (m.tipo !== 'MUEBLE' || m.elevacion >= ALTURA_LIBRE) continue
    const e = esquinasMueble(m)
    for (let i = 0; i < 4; i++) segmentos.push([e[i][0], e[i][1], e[(i + 1) % 4][0], e[(i + 1) % 4][1]])
  }
  return segmentos
}

const distanciaSegmento = (px: number, py: number, [ax, ay, bx, by]: Segmento) => {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
export const posicionLibre = (x: number, y: number, segmentos: Segmento[], radio = RADIO_PERSONA) => segmentos.every((s) => distanciaSegmento(x, y, s) >= radio)

/** Avanza sin atravesar paredes ni muebles; si choca, intenta deslizarse por un solo eje. */
export function moverConColision(x: number, y: number, dx: number, dy: number, segmentos: Segmento[]): [number, number] {
  // En pasos cortos: un cuadro lento (paso largo) no debe saltar al otro lado de una pared.
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (RADIO_PERSONA / 2))), px = dx / n, py = dy / n
  for (let i = 0; i < n; i++) {
    if (posicionLibre(x + px, y + py, segmentos)) { x += px; y += py }
    else if (px && posicionLibre(x + px, y, segmentos)) x += px
    else if (py && posicionLibre(x, y + py, segmentos)) y += py
    else break
  }
  return [x, y]
}

/**
 * Punto de pie frente a un mueble mirando hacia él. Prefiere el frente, aunque haya que pararse más lejos
 * (p. ej. detrás de una vitrina, como en un mostrador); sólo si el frente está tapado prueba los costados y al final la espalda.
 */
export function puntoFrenteA(m: MuebleSh3d, segmentos: Segmento[]): { x: number; y: number; yaw: number } | null {
  const intentos: [number, number][] = [[0, 70], [0, 110], [0, 150], [0, 190], [Math.PI / 2, 70], [-Math.PI / 2, 70], [Math.PI, 70]]
  for (const [giro, separacion] of intentos) {
    const a = m.angulo + giro, mitad = giro === 0 || giro === Math.PI ? m.profundo / 2 : m.ancho / 2
    // Frente del modelo = +y local (hacia el observador en el plano de Sweet Home 3D).
    const fx = -Math.sin(a), fy = Math.cos(a), distancia = mitad + separacion
    const x = m.x + fx * distancia, y = m.y + fy * distancia
    // yaw tal que direccionYaw(yaw) apunte de regreso al mueble: (-sin yaw, cos yaw) = (-fx, -fy).
    if (posicionLibre(x, y, segmentos)) return { x, y, yaw: Math.atan2(fx, -fy) }
  }
  return null
}

/** Punto de inicio: la cámara de recorrido guardada si cae dentro y libre; si no, el centro libre más cercano al frente abierto. */
export function puntoInicio(d: DistribucionMapa, segmentos: Segmento[]): { x: number; y: number; yaw: number; ajustado: boolean } {
  const l = limitesDistribucion(d), o = d.camaras.observador
  if (o && o.x > l.minX && o.x < l.maxX && o.y > l.minY && o.y < l.maxY && posicionLibre(o.x, o.y, segmentos)) return { x: o.x, y: o.y, yaw: o.yaw, ajustado: false }
  const cx = (l.minX + l.maxX) / 2
  for (let y = l.minY + 60; y < l.maxY; y += 20) for (const dx of [0, 40, -40, 80, -80, 160, -160, 240, -240]) {
    if (posicionLibre(cx + dx, y, segmentos)) return { x: cx + dx, y, yaw: 0, ajustado: true }
  }
  return { x: cx, y: (l.minY + l.maxY) / 2, yaw: 0, ajustado: true }
}

// ---------- calidad gráfica ----------
export type CalidadMapa = 'auto' | 'alta' | 'equilibrada' | 'rendimiento'
export const CALIDADES_MAPA: { valor: CalidadMapa; etiqueta: string }[] = [
  { valor: 'auto', etiqueta: 'Automática' }, { valor: 'alta', etiqueta: 'Alta' }, { valor: 'equilibrada', etiqueta: 'Equilibrada' }, { valor: 'rendimiento', etiqueta: 'Rendimiento' },
]
export const esCalidadMapa = (v: unknown): v is CalidadMapa => CALIDADES_MAPA.some((c) => c.valor === v)
/** Resolución interna mínima de la calidad automática (fracción de píxel CSS). */
export const ESCALA_MINIMA_AUTO = 0.6

/**
 * Resolución interna (pixel ratio de three.js) máxima de cada calidad. Rendimiento dibuja a 3/4 y el navegador escala.
 * La automática no pasa de 1.5: en pantallas de densidad 3 dibujar al doble cuesta mucha GPU y batería y casi no se nota.
 */
export function escalaMaxima(calidad: CalidadMapa, dpr: number): number {
  const d = Math.max(1, dpr || 1)
  return calidad === 'rendimiento' ? 0.75 : calidad === 'equilibrada' ? Math.min(d, 1.25) : calidad === 'auto' ? Math.min(d, 1.5) : Math.min(d, 2)
}

/**
 * Punto de partida de la automática según la capacidad del equipo (núcleos y memoria, no si es teléfono);
 * después manda el rendimiento medido. Sin datos se parte de lo conservador.
 */
export function escalaInicial(calidad: CalidadMapa, dpr: number, nucleos?: number, memoriaGb?: number): number {
  if (calidad !== 'auto') return escalaMaxima(calidad, dpr)
  const capaz = (nucleos ?? 0) >= 8 && (memoriaGb ?? 8) >= 8
  const modesto = (nucleos ?? 4) <= 4 || (memoriaGb ?? 8) <= 3
  return Math.min(escalaMaxima('auto', dpr), capaz ? 1.5 : modesto ? 0.85 : 1)
}

export interface EstadoAuto { escala: number; ultimoCambio: number; buenas: number; cuadroAntes: number | null; bajarBloqueado: boolean }
/**
 * Calidad automática con histéresis: baja 15 % si el cuadro típico (p75 en movimiento) pasa de 28 ms (< 36 fps),
 * sube 10 % tras tres ventanas seguidas bajo 18 ms, y nunca cambia más de una vez cada 2 s.
 * Si bajar no mejoró el cuadro (pantalla limitada a 30 Hz, ahorro de batería), regresa y deja de bajar.
 */
export function ajustarEscalaAuto(e: EstadoAuto, maxima: number, cuadroMs: number, ahora: number): EstadoAuto {
  if (ahora - e.ultimoCambio < 2000) return e
  if (e.cuadroAntes !== null) {
    // Primera ventana después de bajar: ¿sirvió?
    // Hacia arriba: deshace el redondeo de la bajada y regresa (al menos) a la escala anterior.
    if (cuadroMs >= e.cuadroAntes * 0.95) return { escala: Math.min(maxima, Math.ceil((e.escala / 0.85) * 100) / 100), ultimoCambio: ahora, buenas: 0, cuadroAntes: null, bajarBloqueado: true }
    e = { ...e, cuadroAntes: null }
  }
  if (cuadroMs > 28 && e.escala > ESCALA_MINIMA_AUTO && !e.bajarBloqueado)
    return { escala: Math.max(ESCALA_MINIMA_AUTO, +(e.escala * 0.85).toFixed(2)), ultimoCambio: ahora, buenas: 0, cuadroAntes: cuadroMs, bajarBloqueado: false }
  if (cuadroMs < 18 && e.escala < maxima) {
    const buenas = e.buenas + 1
    return buenas >= 3 ? { escala: Math.min(maxima, +(e.escala * 1.1).toFixed(2)), ultimoCambio: ahora, buenas: 0, cuadroAntes: null, bajarBloqueado: false } : { ...e, buenas }
  }
  return e.buenas ? { ...e, buenas: 0 } : e
}
