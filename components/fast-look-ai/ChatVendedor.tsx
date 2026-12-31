'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, BookOpen, Package, Send, Sparkles } from 'lucide-react'
import { supabase } from '@/lib/supabase'

// FAST LOOK AI V5.2 P3 · Chat vendedor (sólo lectura).
// Habla con /api/vision/asistente-vendedor. Nunca ofrece botones de "confirmar" (nada se muta).
// Muestra tarjetas de productos (sin costo) y bloques de conocimiento con la fuente.

interface Producto { id: string; nombre: string; codigo: string; precio: number; existencia: number; ubicacion: string; categoria: string; imagen_url: string | null; motivo: string; puntaje: number; calidad: 'exacto' | 'confiable' | 'posible' }
interface Entrada {
  id: string; titulo: string
  descripcion_venta: string | null; beneficios: string | null; caracteristicas: string | null
  compatibilidades: string | null; preguntas_frecuentes: string | null; respuestas_recomendadas: string | null
  advertencias: string | null
  fuente: 'kikeadmin' | 'fabricante' | 'proveedor' | 'externa' | 'hipotesis_ia'
}
interface Conocimiento { producto_id: string; categoria: string | null; directas: Entrada[]; por_categoria: Entrada[] }

type Propuesta =
  | { intencion: 'consulta_tareas'; resumen: string; argumentos: { responsable_nombre: string | null; estado: string | null }; pide_confirmacion: false }
  | { intencion: 'consulta_libre'; resumen: string; argumentos: { respuesta_borrador: string }; pide_confirmacion: false }
  | { intencion: 'consultar_conocimiento'; resumen: string; argumentos: { producto_pista: string; pregunta: string | null }; pide_confirmacion: false }
  | { intencion: 'buscar_productos'; resumen: string; argumentos: { termino: string }; pide_confirmacion: false }
  | { intencion: 'no_entendido'; resumen: string; argumentos: { razon: string }; pide_confirmacion: false }

interface Resolucion { productos?: Producto[]; conocimiento?: Conocimiento | null; conocimiento_resumen?: string }

interface Mensaje { rol: 'usuario' | 'asistente'; texto: string; productos?: Producto[]; conocimiento?: Conocimiento | null; resumenConocimiento?: string | null }

const etiquetaFuente: Record<Entrada['fuente'], string> = {
  kikeadmin: 'Confirmado por KIKEADMIN',
  fabricante: 'Fabricante',
  proveedor: 'Proveedor',
  externa: 'Fuente externa',
  hipotesis_ia: 'Hipótesis IA',
}

export default function ChatVendedor() {
  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const [texto, setTexto] = useState('')
  const [procesando, setProcesando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fin = useRef<HTMLDivElement>(null)

  useEffect(() => { fin.current?.scrollIntoView({ behavior: 'smooth' }) }, [mensajes])

  const enviar = async () => {
    if (!texto.trim() || procesando) return
    const pregunta = texto.trim(); setTexto(''); setError(null)
    const nuevos: Mensaje[] = [...mensajes, { rol: 'usuario', texto: pregunta }]
    setMensajes(nuevos)
    setProcesando(true)
    try {
      const { data: sesion } = await supabase.auth.getSession()
      const r = await fetch('/api/vision/asistente-vendedor', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sesion.session?.access_token ?? ''}`, 'content-type': 'application/json' },
        body: JSON.stringify({ mensaje: pregunta, historial: nuevos.slice(-6).map((m) => ({ rol: m.rol, texto: m.texto })) }),
      })
      const body = await r.json() as { ok: boolean; mensaje?: string; propuesta?: Propuesta; resolucion?: Resolucion }
      if (!r.ok) { setError(body.mensaje || `Error ${r.status}`); return }
      if (!body.propuesta) { setError('Respuesta vacía del servidor'); return }
      setMensajes((m) => [...m, {
        rol: 'asistente',
        texto: body.propuesta!.resumen,
        productos: body.resolucion?.productos || undefined,
        conocimiento: body.resolucion?.conocimiento ?? undefined,
        resumenConocimiento: body.resolucion?.conocimiento_resumen ?? null,
      }])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Fallo de red')
    } finally {
      setProcesando(false)
    }
  }

  const renderConocimiento = (conocimiento: Conocimiento) => {
    const todas = [...conocimiento.directas, ...conocimiento.por_categoria]
    if (todas.length === 0) return <p className="is-nota">No hay conocimiento aprobado para este producto. Pide al administrador que lo registre.</p>
    return <div className="fl-ai-vend-conocimiento">
      {todas.map((e) => <article key={e.id} className={`fl-ai-vend-entrada is-${e.fuente}`}>
        <header><BookOpen size={14} /><strong>{e.titulo}</strong><span>{etiquetaFuente[e.fuente]}</span></header>
        {e.descripcion_venta && <p><b>Descripción:</b> {e.descripcion_venta}</p>}
        {e.caracteristicas && <p><b>Características:</b> {e.caracteristicas}</p>}
        {e.compatibilidades && <p><b>Compatibilidades:</b> {e.compatibilidades}</p>}
        {e.respuestas_recomendadas && <p><b>Qué decirle al cliente:</b> {e.respuestas_recomendadas}</p>}
        {e.advertencias && <p className="is-advertencia"><AlertTriangle size={12} /><b>Advertencia:</b> {e.advertencias}</p>}
      </article>)}
    </div>
  }

  return <div className="fl-ai-chat">
    <div className="fl-ai-chat-mensajes">
      {mensajes.length === 0 && <div className="fl-ai-chat-vacio">
        <Sparkles size={28} />
        <p><strong>Pregunta lo que necesites saber para vender.</strong></p>
        <ul>
          <li>«¿Qué filtros de aceite tenemos?»</li>
          <li>«¿Para qué sirve el filtro FL-0799?»</li>
          <li>«¿Qué le digo al cliente de los puños PROTAPER?»</li>
          <li>«¿Dónde está este producto?»</li>
        </ul>
      </div>}
      {mensajes.map((m, i) => <div key={i} className={`fl-ai-msg is-${m.rol}`}>
        <p>{m.texto}</p>
        {m.productos && m.productos.length > 0 && <div className="fl-ai-vend-productos">
          {m.productos.slice(0, 10).map((p) => <article key={p.id} className="fl-ai-vend-producto">
            {p.imagen_url && <img src={p.imagen_url} alt={p.nombre} loading="lazy" />}
            <div>
              <h4><Package size={14} />{p.nombre}</h4>
              <p className="fl-ai-vend-meta">
                <span>{p.codigo}</span>
                <span>Existencia: <b>{p.existencia}</b></span>
                <span>Precio: <b>${p.precio.toFixed(2)}</b></span>
                {p.ubicacion && <span>Ubicación: <b>{p.ubicacion}</b></span>}
              </p>
            </div>
          </article>)}
        </div>}
        {m.conocimiento && renderConocimiento(m.conocimiento)}
      </div>)}
      <div ref={fin} />
    </div>
    {error && <div className="fl-ai-chat-error"><AlertTriangle size={14} />{error}</div>}
    <div className="fl-ai-chat-input">
      <input type="text" value={texto} placeholder="Pregunta sobre productos, precios, ubicación o cómo vender…"
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !procesando) void enviar() }}
        disabled={procesando} />
      <button type="button" onClick={() => void enviar()} disabled={procesando || !texto.trim()}>
        <Send size={16} />{procesando ? 'Consultando…' : 'Preguntar'}
      </button>
    </div>
  </div>
}
