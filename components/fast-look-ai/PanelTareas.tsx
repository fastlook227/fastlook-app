'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock, Play, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import type { RolUsuario } from '@/types'

type Estado = 'pendiente' | 'en_curso' | 'completada' | 'cancelada'
type Prioridad = 'baja' | 'normal' | 'alta'

interface Tarea {
  id: string; responsable_id: string; creador_id: string; producto_id: string | null
  ubicacion: string | null; descripcion: string; prioridad: Prioridad; fecha_limite: string | null
  estado: Estado; observaciones: string | null; creada_at: string; actualizada_at: string; completada_at: string | null
}

const siguienteEstado: Record<Estado, Estado | null> = { pendiente: 'en_curso', en_curso: 'completada', completada: null, cancelada: null }
const etiqueta: Record<Estado, string> = { pendiente: 'Pendiente', en_curso: 'En curso', completada: 'Completada', cancelada: 'Cancelada' }
const icono: Record<Estado, React.ReactElement> = { pendiente: <Clock size={14} />, en_curso: <Play size={14} />, completada: <CheckCircle2 size={14} />, cancelada: <X size={14} /> }

export default function PanelTareas({ rol }: { rol: RolUsuario }) {
  const [tareas, setTareas] = useState<Tarea[]>([])
  const [aviso, setAviso] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<Estado | 'todas'>('pendiente')
  const [cargando, setCargando] = useState(false)

  const recargar = async () => {
    setCargando(true); setAviso(null)
    try {
      const { data: sesion } = await supabase.auth.getSession()
      const url = filtro === 'todas' ? '/api/vision/tareas' : `/api/vision/tareas?estado=${filtro}`
      const r = await fetch(url, { headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}` } })
      const body = await r.json()
      if (r.status === 503) { setAviso(body.mensaje); setTareas([]); return }
      if (!r.ok) { setAviso(body.mensaje || 'No se pudo cargar.'); return }
      setTareas(body.tareas || [])
    } finally { setCargando(false) }
  }

  useEffect(() => { void recargar() }, [filtro])

  const cambiar = async (id: string, nuevo: Estado) => {
    const { data: sesion } = await supabase.auth.getSession()
    const r = await fetch(`/api/vision/tareas?id=${id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}`, 'content-type': 'application/json' },
      body: JSON.stringify({ estado: nuevo }),
    })
    if (r.ok) void recargar()
  }

  return <div className="fl-ai-tasks">
    <div className="fl-ai-tasks-filters" role="tablist">
      {(['pendiente', 'en_curso', 'completada', 'todas'] as const).map((f) => (
        <button key={f} type="button" aria-selected={filtro === f} className={filtro === f ? 'is-active' : ''} onClick={() => setFiltro(f)}>
          {f === 'todas' ? 'Todas' : etiqueta[f as Estado]}
        </button>
      ))}
    </div>

    {aviso && <p className="fl-ai-aviso" role="alert"><AlertTriangle size={16} />{aviso}</p>}
    {cargando && <p className="fl-ai-aviso">Cargando…</p>}

    <ul className="fl-ai-list">
      {tareas.map((t) => <li key={t.id} className={`fl-ai-card is-${t.prioridad}`}>
        <header>
          <span className="fl-ai-chip">{icono[t.estado]} {etiqueta[t.estado]}</span>
          <span className={`fl-ai-chip-prio is-${t.prioridad}`}>{t.prioridad.toUpperCase()}</span>
        </header>
        <p>{t.descripcion}</p>
        {t.ubicacion && <p><small><strong>Ubicación:</strong> {t.ubicacion}</small></p>}
        {t.fecha_limite && <p><small><strong>Para:</strong> {t.fecha_limite}</small></p>}
        {t.observaciones && <p><small><em>{t.observaciones}</em></small></p>}
        <footer>
          <small>Creada {new Date(t.creada_at).toLocaleString('es-MX')}</small>
          {siguienteEstado[t.estado] && <button type="button" className="fl-ai-btn" onClick={() => void cambiar(t.id, siguienteEstado[t.estado]!)}>
            Marcar {etiqueta[siguienteEstado[t.estado]!].toLowerCase()}
          </button>}
          {rol === 'Admin' && t.estado !== 'cancelada' && t.estado !== 'completada' && <button type="button" className="fl-ai-btn is-ghost" onClick={() => void cambiar(t.id, 'cancelada')}>Cancelar</button>}
        </footer>
      </li>)}
      {!cargando && tareas.length === 0 && <li className="fl-ai-empty">Sin tareas {filtro === 'todas' ? 'registradas' : etiqueta[filtro as Estado].toLowerCase()}s.</li>}
    </ul>
  </div>
}
