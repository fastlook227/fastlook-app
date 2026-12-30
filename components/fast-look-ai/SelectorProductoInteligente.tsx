'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Image as ImgIcon, Plus, Search, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'

export interface ProductoSugerencia {
  id: string; nombre: string; codigo: string
  precio: number; existencia: number; ubicacion: string; categoria: string
  imagen_url: string | null; motivo: string; puntaje: number
  calidad?: 'exacto' | 'confiable' | 'posible'
  preseleccion_segura?: boolean
}

// Selector reutilizable: combina las sugerencias de la propuesta inicial con autocompletar server-side.
// Multi-selección opcional. El componente nunca inventa IDs ni decide por el usuario: todo se confirma al final.
export default function SelectorProductoInteligente({
  sugerenciasIniciales, pista, multiple, elegidos, onCambio, onPedirGeneral,
}: {
  sugerenciasIniciales: ProductoSugerencia[]
  pista: string | null
  multiple: boolean
  elegidos: ProductoSugerencia[]
  onCambio: (xs: ProductoSugerencia[]) => void
  onPedirGeneral?: () => void
}) {
  const [consulta, setConsulta] = useState(pista || '')
  const [buscando, setBuscando] = useState(false)
  const [resultados, setResultados] = useState<ProductoSugerencia[]>([])
  const [error, setError] = useState<string | null>(null)
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null)
  const peticionActual = useRef<AbortController | null>(null)

  // Debounce 250 ms contra /api/vision/productos/buscar. Cancela la petición anterior cuando cambia la consulta
  // para que resultados obsoletos no sobrescriban los recientes (evita "mezcla" entre consultas rápidas).
  useEffect(() => {
    if (temporizador.current) clearTimeout(temporizador.current)
    if (peticionActual.current) { peticionActual.current.abort(); peticionActual.current = null }
    if (consulta.trim().length < 2) { setResultados([]); setBuscando(false); return }
    temporizador.current = setTimeout(async () => {
      const controlador = new AbortController()
      peticionActual.current = controlador
      setBuscando(true); setError(null)
      try {
        const { data: sesion } = await supabase.auth.getSession()
        const r = await fetch(`/api/vision/productos/buscar?q=${encodeURIComponent(consulta.trim())}`, {
          headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}` },
          signal: controlador.signal,
        })
        const body = await r.json()
        if (controlador.signal.aborted) return
        if (!r.ok) { setError(body.mensaje || 'No se pudo buscar.'); return }
        setResultados(body.candidatos || [])
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return
        setError(e instanceof Error ? e.message : 'Fallo de red')
      } finally {
        if (peticionActual.current === controlador) { peticionActual.current = null; setBuscando(false) }
      }
    }, 250)
    return () => {
      if (temporizador.current) clearTimeout(temporizador.current)
      if (peticionActual.current) { peticionActual.current.abort(); peticionActual.current = null }
    }
  }, [consulta])

  const vista = useMemo(() => {
    // Si el usuario no ha tecleado, muestra las sugerencias iniciales; si tecleó, muestra resultados frescos.
    const base = consulta.trim() && resultados.length > 0 ? resultados : sugerenciasIniciales
    const idsElegidos = new Set(elegidos.map((e) => e.id))
    return base.map((p) => ({ ...p, _elegido: idsElegidos.has(p.id) }))
  }, [consulta, resultados, sugerenciasIniciales, elegidos])

  const alternar = (p: ProductoSugerencia) => {
    const esta = elegidos.some((e) => e.id === p.id)
    if (esta) onCambio(elegidos.filter((e) => e.id !== p.id))
    else if (multiple) onCambio([...elegidos, p])
    else onCambio([p])
  }

  const quitar = (id: string) => onCambio(elegidos.filter((e) => e.id !== id))

  return <div className="fl-ai-selector-smart">
    <label className="fl-ai-selector-buscar">
      <Search size={16} aria-hidden="true" />
      <input value={consulta} onChange={(e) => setConsulta(e.target.value)} placeholder="Buscar producto por nombre, código…" aria-label="Buscar producto" />
      {buscando && <span className="fl-ai-selector-loading" aria-live="polite">…</span>}
    </label>

    {error && <p className="fl-ai-aviso-inline"><AlertTriangle size={14} />{error}</p>}

    {elegidos.length > 0 && <div className="fl-ai-selector-chips" aria-label="Productos seleccionados">
      {elegidos.map((p) => <span key={p.id} className="fl-ai-selector-chip">
        <strong>{p.nombre}</strong><small>{p.codigo}</small>
        <button type="button" aria-label={`Quitar ${p.nombre}`} onClick={() => quitar(p.id)}><X size={12} /></button>
      </span>)}
      <small className="fl-ai-selector-contador">{elegidos.length} seleccionado{elegidos.length === 1 ? '' : 's'}</small>
    </div>}

    <ul className="fl-ai-selector-lista" role="listbox">
      {vista.length === 0 && consulta.trim().length >= 2 && !buscando && <li className="fl-ai-empty">
        Sin productos para «{consulta.trim()}».
        {onPedirGeneral && <button type="button" className="fl-ai-btn is-ghost" onClick={onPedirGeneral}>Crear tarea sin producto</button>}
      </li>}
      {vista.length === 0 && consulta.trim().length < 2 && <li className="fl-ai-empty">Escribe al menos 2 caracteres para buscar.</li>}
      {vista.map((p) => <li key={p.id}>
        <button type="button" role="option" aria-selected={p._elegido} className={`fl-ai-selector-item${p._elegido ? ' is-chosen' : ''}`} onClick={() => alternar(p)}>
          <div className="fl-ai-selector-img">{p.imagen_url ? <img src={p.imagen_url} alt="" loading="lazy" /> : <ImgIcon size={22} aria-hidden="true" />}</div>
          <div className="fl-ai-selector-info">
            <strong>{p.nombre}</strong>
            <small>{p.codigo}{p.categoria ? ` · ${p.categoria}` : ''} · existencia {p.existencia} · {p.ubicacion || 'sin ubicación'}</small>
            <small className="fl-ai-selector-motivo">
              {p.calidad && <span className={`fl-ai-selector-calidad is-${p.calidad}`}>{p.calidad === 'exacto' ? 'código exacto' : p.calidad === 'confiable' ? 'coincidencia confiable' : 'posible'}</span>}
              {p.motivo}
            </small>
          </div>
          <div className="fl-ai-selector-accion">{p._elegido ? <X size={16} /> : <Plus size={16} />}</div>
        </button>
      </li>)}
    </ul>
  </div>
}
