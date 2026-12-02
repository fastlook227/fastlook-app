'use client'

import { ClipboardCheck, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { formatearFechaHoraFastLook } from '@/utils/fechas'

interface Propuesta {
  id: string; tipo: 'inventario' | 'externo'; codigo: string; nombre: string; proveedor: string | null
  precio_anterior: number; precio_propuesto: number; precio_actual: number | null; costo: number | null; motivo: string
  estado: 'PENDIENTE' | 'APROBADA' | 'RECHAZADA'; solicitado_por: string; created_at: string; revisado_por: string | null; revisado_at: string | null; nota_revision: string | null
}
const moneda = (v: number | null) => v == null ? '—' : `$${Number(v).toFixed(2)}`

// Sólo Admin: aprobar cambia el precio oficial para ventas NUEVAS; el servidor rechaza si el precio cambió desde la propuesta.
export default function PropuestasPrecio({ onAprobado }: { onAprobado: () => void }) {
  const [propuestas, setPropuestas] = useState<Propuesta[]>([])
  const [disponible, setDisponible] = useState(true)
  const [procesando, setProcesando] = useState<string | null>(null)
  const [error, setError] = useState('')

  const cargar = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('listar_propuestas_precio')
    if (e?.code === 'PGRST202') { setDisponible(false); return }
    if (e) { setError('No fue posible consultar las propuestas de precio.'); return }
    setError(''); setPropuestas((data || []) as Propuesta[])
  }, [])
  useEffect(() => { const t = window.setTimeout(() => void cargar(), 0); return () => window.clearTimeout(t) }, [cargar])

  const revisar = async (p: Propuesta, aprobar: boolean) => {
    if (procesando) return
    const nota = aprobar ? (confirm(`¿Cambiar el precio oficial de ${p.nombre} de ${moneda(p.precio_anterior)} a ${moneda(p.precio_propuesto)}? Aplica a ventas nuevas.`) ? '' : null) : prompt(`Motivo del rechazo de ${moneda(p.precio_propuesto)} en ${p.nombre}:`)?.trim() || null
    if (nota === null) return
    setProcesando(p.id); setError('')
    const { error: e } = await supabase.rpc('revisar_propuesta_precio', { p_id: p.id, p_aprobar: aprobar, p_nota: nota || null })
    setProcesando(null)
    if (e) setError(e.message.match(/^[A-Z_]+: (.+)$/)?.[1] ?? 'No fue posible completar la revisión.')
    else if (aprobar) onAprobado()
    await cargar()
  }

  const pendientes = propuestas.filter((p) => p.estado === 'PENDIENTE')
  if (!disponible || (!propuestas.length && !error)) return null
  return <details className="fl-inventory-form-card" open={pendientes.length > 0}>
    <summary><ClipboardCheck size={18} /> Propuestas de precio oficial ({pendientes.length} pendiente{pendientes.length === 1 ? '' : 's'})</summary>
    <p>Las envía el personal al cambiar un precio durante una venta. El precio permanente sólo cambia al aprobar; las ventas anteriores no se modifican.</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" onClick={() => void cargar()}><RefreshCw size={16} />Actualizar</button>
    {propuestas.map((p) => <article key={p.id}>
      <h3>{p.nombre} <small>{p.codigo}{p.tipo === 'externo' && ` · Proveedor ${p.proveedor}`}</small></h3>
      <p>Precio al proponer <b>{moneda(p.precio_anterior)}</b> → propuesto <b>{moneda(p.precio_propuesto)}</b>{p.precio_actual != null && p.precio_actual !== p.precio_anterior && <> · <b>el precio oficial ya cambió a {moneda(p.precio_actual)}</b></>}{p.costo != null && <> · costo {moneda(p.costo)}</>}</p>
      <p>«{p.motivo}» · {p.solicitado_por} · {formatearFechaHoraFastLook(p.created_at)}</p>
      {p.estado === 'PENDIENTE'
        ? <><button type="button" disabled={Boolean(procesando)} onClick={() => void revisar(p, true)}>{procesando === p.id ? 'Procesando…' : 'Aprobar precio oficial'}</button><button type="button" disabled={Boolean(procesando)} onClick={() => void revisar(p, false)}>Rechazar</button></>
        : <p><b>{p.estado === 'APROBADA' ? 'Aprobada' : 'Rechazada'}</b> por {p.revisado_por} · {p.revisado_at && formatearFechaHoraFastLook(p.revisado_at)}{p.nota_revision ? ` · «${p.nota_revision}»` : ''}</p>}
    </article>)}
  </details>
}
