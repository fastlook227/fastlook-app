'use client'

// Plano 2D del mismo Home.xml: alternativa ligera para teléfonos sin WebGL o con poca memoria. Sin three.js.
// Permite zoom (botones, rueda, pellizco) y desplazamiento cuando no está fijado un encuadre externo.
import { useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import { esquinasMueble, limitesDistribucion, nombreMueble, type DistribucionMapa, type Limites, type MuebleSh3d } from '@/utils/mapa3d'

interface Props {
  distribucion: DistribucionMapa
  seleccionId: string | null
  codigos: Map<string, string>
  marcadores: { id: string; punto: [number, number, number]; destacado?: boolean }[]
  onSeleccion: (mueble: MuebleSh3d) => void
  /** Zona a mostrar (p. ej. el mueble del compartimento); sin ella, todo el plano. */
  encuadre?: Limites | null
}

const ZOOM_MIN = 0.5, ZOOM_MAX = 3, ZOOM_PASO = 1.25
// Umbral en píxeles antes de tratar un gesto como arrastre: evita que un toque corto coma el click sobre un mueble.
const UMBRAL_ARRASTRE = 5

export default function PlanoMapa2D({ distribucion, seleccionId, codigos, marcadores, onSeleccion, encuadre }: Props) {
  const total = useMemo(() => limitesDistribucion(distribucion), [distribucion])
  const l = encuadre ?? total
  const margen = encuadre ? 0 : 40
  // Cuando el padre fija un encuadre (p. ej. acercado al mueble), el mapa no admite zoom aquí para no pelear con el padre.
  const permitirZoom = !encuadre
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const svgRef = useRef<SVGSVGElement>(null)
  const punteros = useRef(new Map<number, { x: number; y: number }>())
  const gesto = useRef<{ tipo: 'nada' | 'arrastre' | 'pellizco'; panInicial?: { x: number; y: number }; origen?: { x: number; y: number }; distanciaInicial?: number; zoomInicial?: number }>({ tipo: 'nada' })
  // Si el gesto se convierte en arrastre o pellizco, se consume el click siguiente para no seleccionar un mueble sin querer.
  const gestoConsumio = useRef(false)

  const baseX = l.minX - margen, baseY = l.minY - margen
  const baseW = l.maxX - l.minX + margen * 2, baseH = l.maxY - l.minY + margen * 2
  const vbW = permitirZoom ? baseW / zoom : baseW
  const vbH = permitirZoom ? baseH / zoom : baseH
  const vbX = permitirZoom ? baseX + baseW / 2 - vbW / 2 + pan.x : baseX
  const vbY = permitirZoom ? baseY + baseH / 2 - vbH / 2 + pan.y : baseY

  const ajustarZoom = (nuevo: number) => {
    const limitado = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nuevo))
    if (limitado === zoom) return
    // Si vuelve al 100 % se vacía el desplazamiento para que «Restablecer vista» y acercar/alejar den una vista predecible.
    if (limitado <= 1 + 1e-6) setPan({ x: 0, y: 0 })
    setZoom(limitado)
  }
  const restablecer = () => { setZoom(1); setPan({ x: 0, y: 0 }) }

  const alRueda = (e: RWheelEvent<SVGSVGElement>) => {
    if (!permitirZoom) return
    e.preventDefault()
    ajustarZoom(zoom * (e.deltaY < 0 ? ZOOM_PASO : 1 / ZOOM_PASO))
  }

  const alPunteroAbajo = (e: RPointerEvent<SVGSVGElement>) => {
    if (!permitirZoom) return
    gestoConsumio.current = false
    punteros.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (punteros.current.size === 2) {
      const [a, b] = [...punteros.current.values()]
      gesto.current = { tipo: 'pellizco', distanciaInicial: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoomInicial: zoom }
    } else if (punteros.current.size === 1 && zoom > 1 + 1e-6) {
      gesto.current = { tipo: 'arrastre', panInicial: { x: pan.x, y: pan.y }, origen: { x: e.clientX, y: e.clientY } }
    } else {
      gesto.current = { tipo: 'nada' }
    }
  }
  const alPunteroMover = (e: RPointerEvent<SVGSVGElement>) => {
    if (!permitirZoom || !punteros.current.has(e.pointerId)) return
    punteros.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const g = gesto.current
    if (g.tipo === 'pellizco' && punteros.current.size === 2 && g.distanciaInicial && g.zoomInicial) {
      const [a, b] = [...punteros.current.values()]
      ajustarZoom(g.zoomInicial * (Math.hypot(a.x - b.x, a.y - b.y) / g.distanciaInicial))
      gestoConsumio.current = true
    } else if (g.tipo === 'arrastre' && g.panInicial && g.origen) {
      const dx = e.clientX - g.origen.x, dy = e.clientY - g.origen.y
      if (Math.hypot(dx, dy) < UMBRAL_ARRASTRE) return
      const rect = svgRef.current?.getBoundingClientRect()
      if (!rect) return
      // Pasamos píxeles de pantalla a mm del plano con la razón vbW/anchoReal.
      setPan({ x: g.panInicial.x - dx * (vbW / rect.width), y: g.panInicial.y - dy * (vbH / rect.height) })
      gestoConsumio.current = true
      svgRef.current?.setPointerCapture?.(e.pointerId)
    }
  }
  const alPunteroArriba = (e: RPointerEvent<SVGSVGElement>) => {
    punteros.current.delete(e.pointerId)
    if (punteros.current.size === 0) gesto.current = { tipo: 'nada' }
  }

  // Lo alto (repisas, exhibidores colgados) se dibuja encima de lo que está en el piso.
  // Los volúmenes (compartimentos) van al final para quedar encima de su mueble; los grupos no se dibujan.
  const muebles = useMemo(() => distribucion.muebles.filter((m) => m.tipo !== 'GRUPO')
    .sort((a, b) => Number(a.id === seleccionId) - Number(b.id === seleccionId) || Number(a.tipo === 'VOLUMEN') - Number(b.tipo === 'VOLUMEN') || a.elevacion - b.elevacion), [distribucion, seleccionId])
  const estiloSvg: CSSProperties = { touchAction: permitirZoom ? 'none' : 'auto' }
  return <div className="fl-mapa-plano-wrap">
    <svg ref={svgRef} className="fl-mapa-plano" viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`} role="img" aria-label="Plano del establecimiento"
      onWheel={alRueda} onPointerDown={alPunteroAbajo} onPointerMove={alPunteroMover} onPointerUp={alPunteroArriba} onPointerCancel={alPunteroArriba}
      onClickCapture={(e) => { if (gestoConsumio.current) { e.stopPropagation(); gestoConsumio.current = false } }} style={estiloSvg}>
      <rect x={baseX} y={baseY} width={baseW} height={baseH} fill="#f5f6f8" />
      {distribucion.paredes.map((p) => <line key={p.id} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke="#101010" strokeWidth={p.grosor} strokeLinecap="square" />)}
      {muebles.map((m) => {
        const puntos = esquinasMueble(m).map(([x, y]) => `${x},${y}`).join(' ')
        const elegido = m.id === seleccionId, codigo = codigos.get(m.id)
        if (m.tipo === 'PUERTA') return <polygon key={m.id} points={puntos} fill="#ffffff" stroke="#858b94" strokeWidth={1} />
        return <g key={m.id} className="fl-mapa-plano-mueble" role="button" tabIndex={0} aria-label={`${nombreMueble(m.nombre)}${codigo ? ` · ${codigo}` : ''}`}
          onClick={() => onSeleccion(m)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSeleccion(m) } }}>
          {m.tipo === 'VOLUMEN'
            ? <polygon points={puntos} fill={elegido ? '#d60000' : '#ffffff'} fillOpacity={elegido ? 0.85 : 0.25} stroke={elegido ? '#5c0000' : '#d60000'} strokeWidth={elegido ? 4 : 2} strokeDasharray={elegido ? undefined : '6 4'} />
            : <polygon points={puntos} fill={elegido ? '#d60000' : codigo ? '#242424' : m.elevacion > 0 ? '#c9ccd1' : '#858b94'} fillOpacity={m.elevacion > 0 ? 0.75 : 0.9}
              stroke={elegido ? '#a90000' : '#ffffff'} strokeWidth={elegido ? 4 : 1.5} />}
          {(codigo || Math.max(m.ancho, m.profundo) >= 100) && <text x={m.x} y={elegido ? m.y - 34 : m.y} textAnchor="middle" dominantBaseline="middle" fontSize={codigo ? 22 : 13} fontWeight={800}
            fill={elegido || codigo ? '#ffffff' : '#101010'} stroke={elegido ? '#101010' : undefined} strokeWidth={elegido ? 5 : undefined} paintOrder="stroke" pointerEvents="none">{codigo || nombreMueble(m.nombre)}</text>}
        </g>
      })}
      {marcadores.map((mk) => <circle key={mk.id} cx={mk.punto[0]} cy={mk.punto[2]} r={mk.destacado ? Math.max(14, (l.maxX - l.minX) / 40) : 6} fill={mk.destacado ? '#d60000' : '#101010'} stroke="#fff" strokeWidth={2} />)}
    </svg>
    {permitirZoom && <div className="fl-mapa-plano-zoom" role="group" aria-label="Zoom del mapa plano">
      <button type="button" aria-label="Acercar el mapa" onClick={() => ajustarZoom(zoom * ZOOM_PASO)} disabled={zoom >= ZOOM_MAX - 1e-6}><Plus aria-hidden /></button>
      <button type="button" aria-label="Alejar el mapa" onClick={() => ajustarZoom(zoom / ZOOM_PASO)} disabled={zoom <= ZOOM_MIN + 1e-6}><Minus aria-hidden /></button>
      <button type="button" aria-label="Restablecer vista" onClick={restablecer} disabled={zoom === 1 && pan.x === 0 && pan.y === 0}><RotateCcw aria-hidden /></button>
      <small aria-live="polite">{Math.round(zoom * 100)}%</small>
    </div>}
  </div>
}
