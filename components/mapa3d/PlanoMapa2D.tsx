'use client'

// Plano 2D del mismo Home.xml: alternativa ligera para teléfonos sin WebGL o con poca memoria. Sin three.js.
import { useMemo } from 'react'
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

export default function PlanoMapa2D({ distribucion, seleccionId, codigos, marcadores, onSeleccion, encuadre }: Props) {
  const total = useMemo(() => limitesDistribucion(distribucion), [distribucion])
  const l = encuadre ?? total
  const margen = encuadre ? 0 : 40
  // Lo alto (repisas, exhibidores colgados) se dibuja encima de lo que está en el piso.
  // Los volúmenes (compartimentos) van al final para quedar encima de su mueble; los grupos no se dibujan. Lo elegido, encima de todo
  // (en planta las filas de un mueble se enciman).
  const muebles = useMemo(() => distribucion.muebles.filter((m) => m.tipo !== 'GRUPO')
    .sort((a, b) => Number(a.id === seleccionId) - Number(b.id === seleccionId) || Number(a.tipo === 'VOLUMEN') - Number(b.tipo === 'VOLUMEN') || a.elevacion - b.elevacion), [distribucion, seleccionId])
  return <svg className="fl-mapa-plano" viewBox={`${l.minX - margen} ${l.minY - margen} ${l.maxX - l.minX + margen * 2} ${l.maxY - l.minY + margen * 2}`} role="img" aria-label="Plano del establecimiento">
    <rect x={l.minX - margen} y={l.minY - margen} width={l.maxX - l.minX + margen * 2} height={l.maxY - l.minY + margen * 2} fill="#f5f6f8" />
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
}
