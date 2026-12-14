'use client'

// Se carga sólo con next/dynamic desde MapaFastLook: three.js nunca entra al paquete del resto de FAST LOOK.
import { useEffect, useRef, useState } from 'react'
import { Eye, Footprints, Map as MapaIcono } from 'lucide-react'
import { crearMotorMapa, type EstadisticasMapa, type MarcadorMapa, type ModoMapa, type MotorMapa } from '@/components/mapa3d/motorMapa3D'
import type { CalidadMapa, DistribucionMapa, MuebleSh3d } from '@/utils/mapa3d'
import { CALIDADES_MAPA, RUTA_MAPA_3D } from '@/utils/mapa3d'

export interface SolicitudMapa { tipo: 'enfocar' | 'caminar' | 'modo'; objetoId?: string | null; punto?: [number, number, number] | null; modo?: ModoMapa; n: number }
interface Props {
  distribucion: DistribucionMapa
  /** Sesión para descargar los modelos (no son públicos). */
  encabezados: HeadersInit
  calidad: CalidadMapa
  /** Panel de FPS/llamadas de dibujo (sólo KIKEADMIN). */
  diagnostico: boolean
  solicitud: SolicitudMapa | null
  marcadores: MarcadorMapa[]
  onSeleccion: (mueble: MuebleSh3d | null, punto: [number, number, number] | null) => void
  onFallo: (mensaje: string) => void
}

/** Lee el motor dos veces por segundo, sólo mientras está abierto: no agrega trabajo a cada cuadro. */
function Diagnostico({ motor }: { motor: React.RefObject<MotorMapa | null> }) {
  const [e, setE] = useState<EstadisticasMapa | null>(null)
  useEffect(() => { const t = setInterval(() => setE(motor.current?.estadisticas() ?? null), 500); return () => clearInterval(t) }, [motor])
  if (!e) return null
  return <dl className="fl-mapa-diagnostico" aria-label="Diagnóstico del visor">
    <dt>FPS</dt><dd>{e.fps === null ? 'reposo' : Math.round(e.fps)}</dd>
    <dt>Cuadro</dt><dd>{e.cuadroMs === null ? '—' : `${e.cuadroMs.toFixed(1)} ms`}</dd>
    <dt>Llamadas</dt><dd>{e.llamadas}</dd>
    <dt>Triángulos</dt><dd>{e.triangulos.toLocaleString('es-MX')}</dd>
    <dt>Calidad</dt><dd>{CALIDADES_MAPA.find((c) => c.valor === e.calidad)?.etiqueta} · ×{e.escala.toFixed(2)}</dd>
  </dl>
}

function Joystick({ onMover }: { onMover: (adelante: number, lateral: number) => void }) {
  const base = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<[number, number]>([0, 0])
  const actualizar = (e: React.PointerEvent) => {
    const r = base.current!.getBoundingClientRect(), radio = r.width / 2
    let dx = (e.clientX - r.left - radio) / radio, dy = (e.clientY - r.top - radio) / radio
    const largo = Math.hypot(dx, dy)
    if (largo > 1) { dx /= largo; dy /= largo }
    setPos([dx, dy]); onMover(-dy, dx)
  }
  const soltar = () => { setPos([0, 0]); onMover(0, 0) }
  return <div ref={base} className="fl-mapa-joystick" role="application" aria-label="Joystick para caminar: arrastra para moverte"
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); actualizar(e) }} onPointerMove={(e) => { if (e.buttons) actualizar(e) }}
    onPointerUp={soltar} onPointerCancel={soltar}>
    <span style={{ transform: `translate(${pos[0] * 34}px, ${pos[1] * 34}px)` }} />
  </div>
}

export default function VisorMapa3D({ distribucion, encabezados, calidad, diagnostico, solicitud, marcadores, onSeleccion, onFallo }: Props) {
  const contenedor = useRef<HTMLDivElement>(null)
  const motor = useRef<MotorMapa | null>(null)
  const callbacks = useRef({ onSeleccion, onFallo })
  const [progreso, setProgreso] = useState<[number, number]>([0, 1])
  const [listo, setListo] = useState(false)
  const [modo, setModo] = useState<ModoMapa>('aerea')
  const [tactil] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches)
  const [ayuda, setAyuda] = useState(true)

  useEffect(() => { callbacks.current = { onSeleccion, onFallo } }, [onSeleccion, onFallo])
  // La calidad inicial se lee al crear el motor; los cambios posteriores no lo recrean (ni recargan modelos).
  const calidadActual = useRef(calidad)
  useEffect(() => { calidadActual.current = calidad; motor.current?.calidad(calidad) }, [calidad])

  useEffect(() => {
    if (!contenedor.current) return
    let m: MotorMapa
    try {
      m = crearMotorMapa(contenedor.current, {
        distribucion, ruta: RUTA_MAPA_3D, encabezados, calidad: calidadActual.current,
        onProgreso: (c, t) => setProgreso([c, t]),
        onListo: () => setListo(true),
        onSeleccion: (mueble, punto) => callbacks.current.onSeleccion(mueble, punto),
        onModo: setModo,
        onError: (mensaje) => callbacks.current.onFallo(mensaje),
      })
    } catch (e) {
      // Sin WebGL (o el navegador lo bloqueó): el contenedor muestra el plano 2D.
      queueMicrotask(() => callbacks.current.onFallo(e instanceof Error ? e.message : 'Este dispositivo no pudo iniciar el 3D.'))
      return
    }
    motor.current = m
    return () => { m.destruir(); motor.current = null }
  }, [distribucion, encabezados])

  useEffect(() => { motor.current?.marcadores(marcadores) }, [marcadores, listo])
  useEffect(() => {
    const m = motor.current
    if (!m || !solicitud || !listo) return
    if (solicitud.tipo === 'modo' && solicitud.modo) m.modo(solicitud.modo)
    if (solicitud.tipo === 'caminar' && solicitud.objetoId) m.caminarA(solicitud.objetoId)
    if (solicitud.tipo === 'enfocar') { m.modo('aerea'); m.enfocar(solicitud.objetoId ?? null, solicitud.punto ?? null) }
  }, [solicitud, listo])

  return <div className="fl-mapa-visor">
    <div ref={contenedor} className="fl-mapa-lienzo" aria-label="Recorrido 3D del establecimiento" />
    {!listo && <div className="fl-mapa-carga" role="status"><strong>Cargando el establecimiento…</strong>
      <div className="fl-mapa-barra"><span style={{ width: `${Math.round((progreso[0] / Math.max(1, progreso[1])) * 100)}%` }} /></div>
      <small>Modelos {progreso[0]} de {progreso[1]}</small></div>}
    <div className="fl-mapa-modos" role="group" aria-label="Vista">
      <button type="button" className={modo === 'aerea' ? 'activo' : ''} aria-pressed={modo === 'aerea'} onClick={() => motor.current?.modo('aerea')}><MapaIcono /> Vista aérea</button>
      <button type="button" className={modo === 'recorrido' ? 'activo' : ''} aria-pressed={modo === 'recorrido'} onClick={() => motor.current?.modo('recorrido')}><Footprints /> Primera persona</button>
      <button type="button" aria-pressed={ayuda} aria-label="Mostrar u ocultar ayuda" onClick={() => setAyuda((a) => !a)}><Eye /></button>
    </div>
    {ayuda && listo && <p className="fl-mapa-ayuda">{modo === 'aerea'
      ? (tactil ? 'Un dedo: girar · dos dedos: acercar y mover · toca un mueble para verlo' : 'Arrastra: girar · rueda: acercar · clic derecho: mover · clic en un mueble para verlo')
      : (tactil ? 'Joystick: caminar · arrastra la pantalla: mirar · toca un mueble para verlo' : 'W A S D: caminar · ← →: girar · R / F: mirar arriba/abajo · arrastra: mirar · Shift: más rápido · clic: ver mueble')}</p>}
    {diagnostico && listo && <Diagnostico motor={motor} />}
    {tactil && listo && modo === 'recorrido' && <Joystick onMover={(a, l) => motor.current?.mover(a, l)} />}
  </div>
}
