'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Send, Sparkles } from 'lucide-react'
import { supabase } from '@/lib/supabase'

type Rol = 'usuario' | 'asistente'
interface Mensaje { rol: Rol; texto: string }

interface CandidatoEmpleado { id: string; nombre: string; rol: string; activo: boolean }
interface CandidatoProducto { id: string; nombre: string; codigo: string }

interface Resolucion { empleado?: CandidatoEmpleado[]; producto?: CandidatoProducto[]; aviso_empleado?: string }

type Propuesta =
  | { intencion: 'crear_tarea'; resumen: string; argumentos: { responsable_nombre: string; descripcion: string; producto_pista: string | null; ubicacion: string | null; prioridad: 'baja' | 'normal' | 'alta' | null; fecha_limite: string | null }; pide_confirmacion: true }
  | { intencion: 'guardar_conocimiento'; resumen: string; argumentos: { producto_pista: string; titulo: string; contenido: string }; pide_confirmacion: true }
  | { intencion: 'consulta_tareas'; resumen: string; argumentos: { responsable_nombre: string | null; estado: string | null }; pide_confirmacion: false }
  | { intencion: 'consulta_libre'; resumen: string; argumentos: { respuesta_borrador: string }; pide_confirmacion: false }
  | { intencion: 'no_entendido'; resumen: string; argumentos: { razon: string }; pide_confirmacion: false }

interface PropuestaConResolucion { propuesta: Propuesta; resolucion: Resolucion }

export default function ChatAdministrativo() {
  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const [texto, setTexto] = useState('')
  const [procesando, setProcesando] = useState(false)
  const [propuesta, setPropuesta] = useState<PropuestaConResolucion | null>(null)
  const [empleadoElegido, setEmpleadoElegido] = useState<CandidatoEmpleado | null>(null)
  const [productoElegido, setProductoElegido] = useState<CandidatoProducto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fin = useRef<HTMLDivElement>(null)

  useEffect(() => { fin.current?.scrollIntoView({ behavior: 'smooth' }) }, [mensajes, propuesta])

  const limpiarPropuesta = () => { setPropuesta(null); setEmpleadoElegido(null); setProductoElegido(null) }

  const enviar = async () => {
    if (!texto.trim() || procesando) return
    const orden = texto.trim(); setTexto(''); setError(null); limpiarPropuesta()
    setMensajes((m) => [...m, { rol: 'usuario', texto: orden }])
    setProcesando(true)
    try {
      const { data: sesion } = await supabase.auth.getSession()
      const r = await fetch('/api/vision/asistente-admin', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify({ mensaje: orden, historial: mensajes.slice(-6) }),
      })
      const body = await r.json()
      if (!r.ok) { setError(body.mensaje || `Error ${r.status}`); return }
      const p = body as PropuestaConResolucion & { ok: boolean }
      setMensajes((m) => [...m, { rol: 'asistente', texto: p.propuesta.resumen }])
      setPropuesta({ propuesta: p.propuesta, resolucion: p.resolucion || {} })
      // Preselección si hay un único candidato.
      if (p.resolucion?.empleado?.length === 1) setEmpleadoElegido(p.resolucion.empleado[0])
      if (p.resolucion?.producto?.length === 1) setProductoElegido(p.resolucion.producto[0])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Fallo de red')
    } finally {
      setProcesando(false)
    }
  }

  const confirmar = async () => {
    if (!propuesta) return
    setError(null); setProcesando(true)
    const { data: sesion } = await supabase.auth.getSession()
    const headers = { Authorization: `Bearer ${sesion.session?.access_token ?? ''}`, 'content-type': 'application/json' }
    try {
      const p = propuesta.propuesta
      if (p.intencion === 'crear_tarea') {
        if (!empleadoElegido) { setError('Elige el empleado responsable.'); return }
        const r = await fetch('/api/vision/tareas', {
          method: 'POST', headers,
          body: JSON.stringify({
            responsable_id: empleadoElegido.id,
            producto_id: productoElegido?.id || null,
            ubicacion: p.argumentos.ubicacion,
            descripcion: p.argumentos.descripcion,
            prioridad: p.argumentos.prioridad || 'normal',
            fecha_limite: p.argumentos.fecha_limite,
          }),
        })
        const body = await r.json()
        if (!r.ok) { setError(body.mensaje || 'No se pudo crear la tarea.'); return }
        setMensajes((m) => [...m, { rol: 'asistente', texto: `Tarea creada para ${body.responsable_nombre || empleadoElegido.nombre}. Nota: no se envió notificación externa.` }])
      } else if (p.intencion === 'guardar_conocimiento') {
        if (!productoElegido) { setError('Elige el producto.'); return }
        const r = await fetch('/api/vision/conocimiento', {
          method: 'POST', headers,
          body: JSON.stringify({ producto_id: productoElegido.id, titulo: p.argumentos.titulo, descripcion_venta: p.argumentos.contenido, aprobado: true }),
        })
        const body = await r.json()
        if (!r.ok) { setError(body.mensaje || 'No se pudo guardar.'); return }
        setMensajes((m) => [...m, { rol: 'asistente', texto: `Conocimiento guardado y aprobado para ${productoElegido.nombre}.` }])
      }
      limpiarPropuesta()
    } finally { setProcesando(false) }
  }

  return <div className="fl-ai-chat">
    <div className="fl-ai-chat-log" aria-live="polite">
      {mensajes.length === 0 && <p className="fl-ai-empty">
        Escríbele una orden a FAST LOOK AI. Ejemplos:<br />
        · «Dile a Kaminari que acomode los filtros de aceite en A1.»<br />
        · «Guarda esta instrucción para vender los puños PROTAPER…»<br />
        · «¿Qué tareas tiene Kaminari?»
      </p>}
      {mensajes.map((m, i) => <div key={i} className={`fl-ai-msg is-${m.rol}`}><span>{m.rol === 'usuario' ? 'Tú' : 'FAST LOOK AI'}</span><p>{m.texto}</p></div>)}

      {propuesta && <div className="fl-ai-propuesta">
        <header><Sparkles size={16} /><strong>Propuesta ({propuesta.propuesta.intencion.replace('_', ' ')})</strong></header>
        {propuesta.propuesta.intencion === 'crear_tarea' && <>
          <p>Descripción: <strong>{propuesta.propuesta.argumentos.descripcion}</strong></p>
          {propuesta.propuesta.argumentos.ubicacion && <p>Ubicación: {propuesta.propuesta.argumentos.ubicacion}</p>}
          {propuesta.propuesta.argumentos.fecha_limite && <p>Fecha límite: {propuesta.propuesta.argumentos.fecha_limite}</p>}
          {propuesta.resolucion.aviso_empleado && <p className="fl-ai-aviso-inline"><AlertTriangle size={14} />{propuesta.resolucion.aviso_empleado}</p>}
          <SelectorEmpleado candidatos={propuesta.resolucion.empleado || []} elegido={empleadoElegido} onElegir={setEmpleadoElegido} pista={propuesta.propuesta.argumentos.responsable_nombre} />
          {propuesta.propuesta.argumentos.producto_pista && <SelectorProducto candidatos={propuesta.resolucion.producto || []} elegido={productoElegido} onElegir={setProductoElegido} pista={propuesta.propuesta.argumentos.producto_pista} />}
        </>}
        {propuesta.propuesta.intencion === 'guardar_conocimiento' && <>
          <p>Título: <strong>{propuesta.propuesta.argumentos.titulo}</strong></p>
          <p className="fl-ai-preview">{propuesta.propuesta.argumentos.contenido}</p>
          <SelectorProducto candidatos={propuesta.resolucion.producto || []} elegido={productoElegido} onElegir={setProductoElegido} pista={propuesta.propuesta.argumentos.producto_pista} />
        </>}
        {propuesta.propuesta.intencion === 'consulta_libre' && <p className="fl-ai-preview">{propuesta.propuesta.argumentos.respuesta_borrador}</p>}
        {propuesta.propuesta.intencion === 'no_entendido' && <p className="fl-ai-aviso-inline"><AlertTriangle size={14} />{propuesta.propuesta.argumentos.razon}</p>}

        {propuesta.propuesta.pide_confirmacion && <div className="fl-ai-form-actions">
          <button type="button" onClick={limpiarPropuesta}>Descartar</button>
          <button type="button" className="fl-ai-btn is-primary" onClick={() => void confirmar()} disabled={procesando}><CheckCircle2 size={16} />Confirmar y ejecutar</button>
        </div>}
      </div>}

      {error && <p className="fl-ai-aviso" role="alert"><AlertTriangle size={16} />{error}</p>}
      <div ref={fin} />
    </div>

    <form className="fl-ai-chat-input" onSubmit={(e) => { e.preventDefault(); void enviar() }}>
      <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribe una orden…" aria-label="Orden al asistente" />
      <button type="submit" disabled={procesando || !texto.trim()}><Send size={18} />{procesando ? '…' : 'Enviar'}</button>
    </form>
  </div>
}

function SelectorEmpleado({ candidatos, elegido, onElegir, pista }: { candidatos: CandidatoEmpleado[]; elegido: CandidatoEmpleado | null; onElegir: (c: CandidatoEmpleado) => void; pista: string }) {
  if (candidatos.length === 0) return <p className="fl-ai-aviso-inline"><AlertTriangle size={14} />No encontramos un empleado llamado «{pista}».</p>
  if (candidatos.length === 1) return <p>Responsable: <strong>{candidatos[0].nombre}</strong></p>
  return <div className="fl-ai-selector"><p>Elige el empleado responsable:</p>{candidatos.map((c) => <label key={c.id}><input type="radio" name="emp" checked={elegido?.id === c.id} onChange={() => onElegir(c)} />{c.nombre} ({c.rol})</label>)}</div>
}

function SelectorProducto({ candidatos, elegido, onElegir, pista }: { candidatos: CandidatoProducto[]; elegido: CandidatoProducto | null; onElegir: (c: CandidatoProducto) => void; pista: string | null }) {
  if (candidatos.length === 0) return <p className="fl-ai-aviso-inline"><AlertTriangle size={14} />No encontramos producto por «{pista}».</p>
  if (candidatos.length === 1) return <p>Producto: <strong>{candidatos[0].nombre}</strong> · {candidatos[0].codigo}</p>
  return <div className="fl-ai-selector"><p>Elige el producto:</p>{candidatos.map((c) => <label key={c.id}><input type="radio" name="prod" checked={elegido?.id === c.id} onChange={() => onElegir(c)} />{c.nombre} · {c.codigo}</label>)}</div>
}
