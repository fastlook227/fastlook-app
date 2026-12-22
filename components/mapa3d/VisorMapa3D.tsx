'use client'

// Se carga sólo con next/dynamic desde MapaFastLook: three.js nunca entra al paquete del resto de FAST LOOK.
import { useEffect, useRef, useState } from 'react'
import { Eye, Footprints, Map as MapaIcono } from 'lucide-react'
import { crearMotorMapa, type ContornoMapa, type MarcadorMapa, type ModoMapa, type MotorMapa } from '@/components/mapa3d/motorMapa3D'
import type { DistribucionMapa, MuebleSh3d } from '@/utils/mapa3d'
import { RUTA_MAPA_3D, SIN_PUNTO_ACCESIBLE } from '@/utils/mapa3d'

export interface SolicitudMapa { tipo: 'enfocar' | 'caminar' | 'modo' | 'general'; objetoId?: string | null; punto?: [number, number, number] | null; modo?: ModoMapa; n: number }
interface Props {
  distribucion: DistribucionMapa
  /** Sesión para descargar los modelos (no son públicos). */
  encabezados: HeadersInit
  solicitud: SolicitudMapa | null
  marcadores: MarcadorMapa[]
  /** Contornos punteados sobre compartimentos invisibles. Arreglo vacío los apaga. */
  contornos?: ContornoMapa[]
  onSeleccion: (mueble: MuebleSh3d | null, punto: [number, number, number] | null) => void
  /** Clic en un contorno: devuelve las ubicaciones del contorno (una o varias si comparten mueble). */
  onContorno?: (ubicaciones: { id: string; codigo: string }[]) => void
  onFallo: (mensaje: string) => void
  /** Mensajes para quien usa el mapa (p. ej. no hay dónde pararse para «Caminar aquí»). */
  onAviso: (mensaje: string) => void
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

export default function VisorMapa3D({ distribucion, encabezados, solicitud, marcadores, contornos, onSeleccion, onContorno, onFallo, onAviso }: Props) {
  const contenedor = useRef<HTMLDivElement>(null)
  const motor = useRef<MotorMapa | null>(null)
  const callbacks = useRef({ onSeleccion, onContorno, onFallo, onAviso })
  const [progreso, setProgreso] = useState<[number, number]>([0, 1])
  const [listo, setListo] = useState(false)
  const [modo, setModo] = useState<ModoMapa>('aerea')
  const [tactil] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches)
  const [ayuda, setAyuda] = useState(true)

  useEffect(() => { callbacks.current = { onSeleccion, onContorno, onFallo, onAviso } }, [onSeleccion, onContorno, onFallo, onAviso])

  useEffect(() => {
    if (!contenedor.current) return
    let m: MotorMapa
    try {
      m = crearMotorMapa(contenedor.current, {
        // Calidad automática: el motor ajusta la resolución interna según el equipo; no hay nada que configurar.
        distribucion, ruta: RUTA_MAPA_3D, encabezados, calidad: 'auto',
        onProgreso: (c, t) => setProgreso([c, t]),
        onListo: () => setListo(true),
        onSeleccion: (mueble, punto) => callbacks.current.onSeleccion(mueble, punto),
        onContorno: (ubis) => callbacks.current.onContorno?.(ubis),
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
  useEffect(() => { motor.current?.contornos(contornos ?? []) }, [contornos, listo])
  useEffect(() => {
    const m = motor.current
    if (!m || !solicitud || !listo) return
    if (solicitud.tipo === 'modo' && solicitud.modo) m.modo(solicitud.modo)
    if (solicitud.tipo === 'caminar' && solicitud.objetoId) { if (m.caminarA(solicitud.objetoId)) contenedor.current?.focus({ preventScroll: true }); else callbacks.current.onAviso(`${SIN_PUNTO_ACCESIBLE}.`) }
    if (solicitud.tipo === 'enfocar') { m.modo('aerea'); m.enfocar(solicitud.objetoId ?? null, solicitud.punto ?? null) }
    if (solicitud.tipo === 'general') { m.modo('aerea'); m.general() }
  }, [solicitud, listo])

  return <div className="fl-mapa-visor">
    {/* Enfocable: en primera persona el teclado (W A S D, ESPACIO) es del visor sin que un botón enfocado se lo quite. */}
    <div ref={contenedor} className="fl-mapa-lienzo" tabIndex={-1} aria-label="Recorrido 3D del establecimiento" />
    {!listo && <div className="fl-mapa-carga" role="status"><strong>Cargando el establecimiento…</strong>
      <div className="fl-mapa-barra"><span style={{ width: `${Math.round((progreso[0] / Math.max(1, progreso[1])) * 100)}%` }} /></div>
      <small>Modelos {progreso[0]} de {progreso[1]}</small></div>}
    <div className="fl-mapa-modos" role="group" aria-label="Vista">
      <button type="button" className={modo === 'aerea' ? 'activo' : ''} aria-pressed={modo === 'aerea'} onClick={() => motor.current?.modo('aerea')}><MapaIcono /> Vista aérea</button>
      <button type="button" className={modo === 'recorrido' ? 'activo' : ''} aria-pressed={modo === 'recorrido'} onClick={() => { motor.current?.modo('recorrido'); contenedor.current?.focus({ preventScroll: true }) }}><Footprints /> Primera persona</button>
      <button type="button" aria-pressed={ayuda} aria-label="Mostrar u ocultar ayuda" onClick={() => setAyuda((a) => !a)}><Eye /></button>
    </div>
    {ayuda && listo && <p className="fl-mapa-ayuda">{modo === 'aerea'
      ? (tactil ? 'Un dedo: girar · dos dedos: acercar y mover · toca un mueble para verlo' : 'Arrastra: girar · rueda: acercar · clic derecho: mover · clic en un mueble para verlo')
      : (tactil ? 'Joystick: caminar · arrastra la pantalla: mirar · toca un mueble para verlo' : 'W A S D: caminar · mantén ESPACIO: más rápido · ← →: girar · R / F: mirar arriba/abajo · arrastra: mirar · clic: ver mueble')}</p>}
    {tactil && listo && modo === 'recorrido' && <Joystick onMover={(a, l) => motor.current?.mover(a, l)} />}
  </div>
}
