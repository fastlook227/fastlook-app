'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import type { Producto, RolUsuario } from '@/types'

interface Entrada {
  id: string; titulo: string
  descripcion_venta: string | null; beneficios: string | null; caracteristicas: string | null
  compatibilidades: string | null; preguntas_frecuentes: string | null; objeciones: string | null
  respuestas_recomendadas: string | null; instrucciones_instalacion: string | null
  venta_cruzada: string | null; advertencias: string | null
  aprobado: boolean; actualizado_at: string
}

export default function PanelConocimiento({ rol }: { rol: RolUsuario }) {
  const [productos, setProductos] = useState<Producto[]>([])
  const [productoId, setProductoId] = useState<string>('')
  const [entradas, setEntradas] = useState<Entrada[]>([])
  const [aviso, setAviso] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const [editando, setEditando] = useState<Partial<Entrada> | null>(null)
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('productos').select('id, codigo, nombre').eq('archivado', false).order('nombre').limit(500)
      setProductos((data as Producto[]) || [])
    })()
  }, [])

  useEffect(() => {
    if (!productoId) { setEntradas([]); return }
    setCargando(true); setAviso(null)
    void (async () => {
      try {
        const { data: sesion } = await supabase.auth.getSession()
        const r = await fetch(`/api/vision/conocimiento?producto_id=${productoId}`, { headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}` } })
        const body = await r.json()
        if (r.status === 503) { setAviso(body.mensaje); setEntradas([]); return }
        if (!r.ok) { setAviso(body.mensaje || 'No se pudo cargar.'); return }
        setEntradas(body.entradas || [])
      } finally { setCargando(false) }
    })()
  }, [productoId])

  const guardar = async () => {
    if (!editando || !productoId) return
    setGuardando(true)
    try {
      const { data: sesion } = await supabase.auth.getSession()
      const r = await fetch('/api/vision/conocimiento', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ...editando, producto_id: productoId, aprobado: true }),
      })
      const body = await r.json()
      if (!r.ok) { setAviso(body.mensaje || 'No se pudo guardar.'); return }
      setEditando(null)
      // Recarga
      setProductoId((p) => p)
      const r2 = await fetch(`/api/vision/conocimiento?producto_id=${productoId}`, { headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}` } })
      const body2 = await r2.json()
      setEntradas(body2.entradas || [])
    } finally { setGuardando(false) }
  }

  const eliminar = async (id: string) => {
    if (!confirm('¿Eliminar este conocimiento?')) return
    const { data: sesion } = await supabase.auth.getSession()
    const r = await fetch(`/api/vision/conocimiento?id=${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}` } })
    if (r.ok) setEntradas((xs) => xs.filter((x) => x.id !== id))
  }

  return <div className="fl-ai-knowledge">
    <div className="fl-ai-knowledge-top">
      <label>Producto<select value={productoId} onChange={(e) => setProductoId(e.target.value)}>
        <option value="">— Elige un producto —</option>
        {productos.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {p.codigo}</option>)}
      </select></label>
      {rol === 'Admin' && productoId && !editando && <button type="button" className="fl-ai-btn is-primary" onClick={() => setEditando({ titulo: '' })}><Plus size={16} />Añadir entrada</button>}
    </div>

    {aviso && <p className="fl-ai-aviso" role="alert"><AlertTriangle size={16} />{aviso}</p>}
    {cargando && <p className="fl-ai-aviso">Cargando…</p>}

    {editando && rol === 'Admin' && <div className="fl-ai-form" role="form">
      <label>Título (obligatorio)<input value={editando.titulo || ''} onChange={(e) => setEditando({ ...editando, titulo: e.target.value })} placeholder="p. ej. Puños amarillos — argumentos de venta" /></label>
      <label>Descripción de venta<textarea value={editando.descripcion_venta || ''} onChange={(e) => setEditando({ ...editando, descripcion_venta: e.target.value })} rows={2} /></label>
      <label>Beneficios<textarea value={editando.beneficios || ''} onChange={(e) => setEditando({ ...editando, beneficios: e.target.value })} rows={2} /></label>
      <label>Compatibilidades verificadas<textarea value={editando.compatibilidades || ''} onChange={(e) => setEditando({ ...editando, compatibilidades: e.target.value })} rows={2} placeholder="No inventes compatibilidades; deja vacío si no sabes." /></label>
      <label>Objeciones y respuestas<textarea value={editando.objeciones || ''} onChange={(e) => setEditando({ ...editando, objeciones: e.target.value })} rows={2} /></label>
      <label>Venta cruzada<textarea value={editando.venta_cruzada || ''} onChange={(e) => setEditando({ ...editando, venta_cruzada: e.target.value })} rows={2} /></label>
      <label>Advertencias<textarea value={editando.advertencias || ''} onChange={(e) => setEditando({ ...editando, advertencias: e.target.value })} rows={2} /></label>
      <div className="fl-ai-form-actions">
        <button type="button" onClick={() => setEditando(null)}>Cancelar</button>
        <button type="button" className="fl-ai-btn is-primary" onClick={() => void guardar()} disabled={guardando || !editando.titulo}>Guardar</button>
      </div>
    </div>}

    <ul className="fl-ai-list">
      {entradas.map((e) => <li key={e.id} className="fl-ai-card">
        <header><strong>{e.titulo}</strong>{e.aprobado ? <span className="fl-ai-chip is-ok"><CheckCircle2 size={14} />Aprobado</span> : <span className="fl-ai-chip">Borrador</span>}</header>
        {e.descripcion_venta && <p>{e.descripcion_venta}</p>}
        {e.beneficios && <p><small><strong>Beneficios:</strong> {e.beneficios}</small></p>}
        {e.compatibilidades && <p><small><strong>Compatibilidades:</strong> {e.compatibilidades}</small></p>}
        {e.advertencias && <p className="fl-ai-aviso-inline"><AlertTriangle size={14} /> {e.advertencias}</p>}
        <footer><small>Actualizado {new Date(e.actualizado_at).toLocaleString('es-MX')}</small>{rol === 'Admin' && <button type="button" onClick={() => void eliminar(e.id)} aria-label="Eliminar"><Trash2 size={14} /></button>}</footer>
      </li>)}
      {!cargando && productoId && entradas.length === 0 && <li className="fl-ai-empty">Sin conocimiento registrado para este producto todavía.</li>}
    </ul>
  </div>
}
