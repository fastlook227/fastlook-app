'use client'

import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, DollarSign, Eye, PlayCircle, RefreshCw, Type as TypeIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'

interface EstadoIndiceVisual { total_productos: number; con_imagen: number; indexados: number; pendientes: number; ultima_actualizacion: string | null }
interface EstadoIndiceTexto { total_productos: number; indexados: number; pendientes: number; ultima_actualizacion: string | null }
interface EstadoPresupuesto { tope_mensual_usd: number; gasto_confirmado_usd: number; reservado_pendiente_usd: number; disponible_usd: number; por_pool: Record<string, number>; mes_inicio: string }

interface EstadoVisualResp { ok: boolean; proveedor?: string; estado?: EstadoIndiceVisual | null; instalado?: boolean; motivo?: string | null }
interface EstadoTextoResp { ok: boolean; proveedor?: string; estado?: EstadoIndiceTexto | null; instalado?: boolean; motivo?: string | null; presupuesto?: EstadoPresupuesto | null; presupuesto_instalado?: boolean; presupuesto_motivo?: string | null }

const formatearFecha = (s: string | null | undefined) => {
  if (!s) return 'nunca'
  try { return new Date(s).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) } catch { return s }
}

const formatearUSD = (n: number) => `$${n.toFixed(4).replace(/\.?0+$/, '')} USD`

// Panel KIKEADMIN · Inteligencia del inventario (V5.2 Fase 1).
// NO inicia indexación automática al montar: muestra estado y espera acción explícita del admin.
// NO permite dos lotes simultáneos del mismo tipo (un botón, estado "ejecutando").
export default function PanelInteligencia() {
  const [visual, setVisual] = useState<EstadoVisualResp | null>(null)
  const [texto, setTexto] = useState<EstadoTextoResp | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const [ejecutandoVisual, setEjecutandoVisual] = useState(false)
  const [ejecutandoTexto, setEjecutandoTexto] = useState(false)
  const [ultimoReporte, setUltimoReporte] = useState<Record<string, unknown> | null>(null)

  const obtenerToken = useCallback(async () => {
    const { data } = await supabase.auth.getSession()
    return data.session?.access_token || ''
  }, [])

  const refrescar = useCallback(async () => {
    setCargando(true); setAviso(null)
    try {
      const auth = `Bearer ${await obtenerToken()}`
      const [rv, rt] = await Promise.all([
        fetch('/api/vision/indexar', { headers: { Authorization: auth } }),
        fetch('/api/vision/indexar-texto', { headers: { Authorization: auth } }),
      ])
      setVisual(await rv.json())
      setTexto(await rt.json())
    } catch (e) {
      setAviso(`No fue posible leer el estado: ${e instanceof Error ? e.message : 'desconocido'}`)
    } finally { setCargando(false) }
  }, [obtenerToken])

  useEffect(() => {
    // Cargar estado inicial desde el servidor. setState ocurre en una closure asíncrona:
    // la regla react-hooks/set-state-in-effect sólo marca setState sincrónico en el cuerpo.
    void (async () => { await refrescar() })()
  }, [refrescar])

  const correrLote = async (tipo: 'visual' | 'texto') => {
    if (tipo === 'visual' && ejecutandoVisual) return
    if (tipo === 'texto' && ejecutandoTexto) return
    const setFlag = tipo === 'visual' ? setEjecutandoVisual : setEjecutandoTexto
    setFlag(true); setAviso(null); setUltimoReporte(null)
    try {
      const auth = `Bearer ${await obtenerToken()}`
      const r = await fetch(tipo === 'visual' ? '/api/vision/indexar' : '/api/vision/indexar-texto', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: auth },
        body: JSON.stringify(tipo === 'visual' ? { lote: 10 } : { lote: 50 }),
      })
      const body = await r.json()
      setUltimoReporte({ tipo, status: r.status, ...body })
      if (!r.ok) setAviso(body.mensaje || `Error ${r.status}`)
      await refrescar()
    } catch (e) {
      setAviso(`Falla ejecutando lote: ${e instanceof Error ? e.message : 'desconocido'}`)
    } finally { setFlag(false) }
  }

  const estadoVisual = visual?.estado
  const estadoTexto = texto?.estado
  const presupuesto = texto?.presupuesto
  const coberturaVisual = estadoVisual && estadoVisual.con_imagen > 0 ? Math.round((estadoVisual.indexados / estadoVisual.con_imagen) * 100) : 0
  const coberturaTexto = estadoTexto && estadoTexto.total_productos > 0 ? Math.round((estadoTexto.indexados / estadoTexto.total_productos) * 100) : 0

  return <div className="fl-ai-inteligencia">
    <header className="fl-ai-inteligencia-head">
      <div><Activity size={18} /><h2>Inteligencia del inventario</h2></div>
      <button type="button" onClick={() => void refrescar()} disabled={cargando}>
        <RefreshCw size={14} className={cargando ? 'is-girando' : ''} />Actualizar
      </button>
    </header>

    {aviso && <p className="fl-ai-inteligencia-aviso"><AlertTriangle size={14} />{aviso}</p>}

    <div className="fl-ai-inteligencia-grid">
      {/* Índice visual V4 */}
      <article className="fl-ai-inteligencia-tarjeta">
        <header><Eye size={16} /><h3>Índice visual (V4)</h3></header>
        {!visual && <p className="is-nota">Cargando…</p>}
        {visual && !visual.instalado && <p className="is-nota"><AlertTriangle size={14} />{visual.motivo || 'No instalado.'}</p>}
        {visual?.instalado && estadoVisual && <>
          <dl>
            <div><dt>Proveedor</dt><dd>{visual.proveedor}</dd></div>
            <div><dt>Productos con imagen</dt><dd>{estadoVisual.con_imagen}</dd></div>
            <div><dt>Indexados</dt><dd>{estadoVisual.indexados}</dd></div>
            <div><dt>Pendientes</dt><dd>{estadoVisual.pendientes}</dd></div>
            <div><dt>Cobertura</dt><dd>{coberturaVisual}%</dd></div>
            <div><dt>Última actualización</dt><dd>{formatearFecha(estadoVisual.ultima_actualizacion)}</dd></div>
          </dl>
          <button type="button" className="fl-ai-inteligencia-boton"
            onClick={() => void correrLote('visual')}
            disabled={ejecutandoVisual || visual.proveedor === 'none'}>
            <PlayCircle size={14} />{ejecutandoVisual ? 'Procesando…' : 'Indexar lote (10)'}
          </button>
          {visual.proveedor === 'none' && <p className="is-nota">Proveedor visual no configurado. Setea VISION_EMBEDDING_PROVIDER.</p>}
        </>}
      </article>

      {/* Índice textual V5.2 */}
      <article className="fl-ai-inteligencia-tarjeta">
        <header><TypeIcon size={16} /><h3>Índice semántico de texto (V5.2)</h3></header>
        {!texto && <p className="is-nota">Cargando…</p>}
        {texto && !texto.instalado && <p className="is-nota"><AlertTriangle size={14} />{texto.motivo || 'No instalado.'}</p>}
        {texto?.instalado && estadoTexto && <>
          <dl>
            <div><dt>Proveedor</dt><dd>{texto.proveedor}</dd></div>
            <div><dt>Productos activos</dt><dd>{estadoTexto.total_productos}</dd></div>
            <div><dt>Indexados</dt><dd>{estadoTexto.indexados}</dd></div>
            <div><dt>Pendientes</dt><dd>{estadoTexto.pendientes}</dd></div>
            <div><dt>Cobertura</dt><dd>{coberturaTexto}%</dd></div>
            <div><dt>Última actualización</dt><dd>{formatearFecha(estadoTexto.ultima_actualizacion)}</dd></div>
          </dl>
          <button type="button" className="fl-ai-inteligencia-boton"
            onClick={() => void correrLote('texto')}
            disabled={ejecutandoTexto || texto.proveedor === 'none' || !texto.presupuesto_instalado}>
            <PlayCircle size={14} />{ejecutandoTexto ? 'Procesando…' : 'Indexar lote (50)'}
          </button>
          {texto.proveedor === 'none' && <p className="is-nota">Proveedor de texto no configurado. Setea TEXTO_EMBEDDING_PROVIDER=openai.</p>}
          {!texto.presupuesto_instalado && <p className="is-nota">Aplica fastlook_ai_v52_consumo.sql para habilitar el tope mensual.</p>}
        </>}
      </article>

      {/* Presupuesto V5.2 */}
      <article className="fl-ai-inteligencia-tarjeta">
        <header><DollarSign size={16} /><h3>Presupuesto V5.2 (mes actual)</h3></header>
        {!presupuesto && <p className="is-nota">{texto?.presupuesto_motivo || 'Sin datos de presupuesto.'}</p>}
        {presupuesto && <>
          <dl>
            <div><dt>Tope mensual</dt><dd>{formatearUSD(presupuesto.tope_mensual_usd)}</dd></div>
            <div><dt>Gasto confirmado</dt><dd>{formatearUSD(presupuesto.gasto_confirmado_usd)}</dd></div>
            <div><dt>Reservado pendiente</dt><dd>{formatearUSD(presupuesto.reservado_pendiente_usd)}</dd></div>
            <div><dt>Disponible</dt><dd>{formatearUSD(presupuesto.disponible_usd)}</dd></div>
            {Object.entries(presupuesto.por_pool).map(([pool, usd]) => (
              <div key={pool}><dt>Pool «{pool}»</dt><dd>{formatearUSD(usd)}</dd></div>
            ))}
          </dl>
        </>}
      </article>
    </div>

    {ultimoReporte && <details className="fl-ai-inteligencia-reporte">
      <summary>Último reporte del lote</summary>
      <pre>{JSON.stringify(ultimoReporte, null, 2)}</pre>
    </details>}
  </div>
}
