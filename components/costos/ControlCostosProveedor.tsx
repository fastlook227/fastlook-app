'use client'

import { AlertTriangle, Eye, EyeOff, X } from 'lucide-react'
import { type FormEvent, useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '@/lib/supabase'

export interface EstadoCostos { disponible: boolean; visibles: boolean; expira: string | null }

const MENSAJES: Record<string, string> = {
  INCORRECTA: 'Contraseña incorrecta.', BLOQUEADO: 'Demasiados intentos. Vuelve a intentarlo en 15 minutos.',
  NO_CONFIGURADO: 'La contraseña de costos aún no está configurada.', SIN_SESION: 'Tu sesión no es válida. Inicia sesión nuevamente.',
}

// Botón de ojo compartido (Catálogo de proveedores y Sugerencias de precio). La base de datos valida la contraseña, el
// bloqueo de intentos y el permiso de 15 minutos por sesión; aquí sólo se pide y se envía. Nada se guarda en el navegador.
export default function ControlCostosProveedor({ estado, onCambio, className = '' }: { estado: EstadoCostos; onCambio: () => void; className?: string }) {
  const [pidiendo, setPidiendo] = useState(false)
  // Al vencer el permiso se vuelve a consultar: el servidor ya responde sin costos.
  useEffect(() => {
    if (!estado.visibles || !estado.expira) return
    const t = window.setTimeout(onCambio, Math.max(0, new Date(estado.expira).getTime() - Date.now()) + 500)
    return () => window.clearTimeout(t)
  }, [estado.visibles, estado.expira, onCambio])
  if (!estado.disponible) return null
  const ocultar = async () => { await supabase.rpc('bloquear_costos_proveedor'); onCambio() }
  return <>
    {estado.visibles
      ? <button type="button" className={`fl-costos-eye is-open ${className}`} onClick={() => void ocultar()} aria-pressed="true" title={estado.expira ? `Visibles hasta ${new Date(estado.expira).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : undefined}><Eye size={17} />Ocultar costos</button>
      : <button type="button" className={`fl-costos-eye ${className}`} onClick={() => setPidiendo(true)} aria-pressed="false"><EyeOff size={17} />Ver costos</button>}
    {pidiendo && <DialogoClave onCerrar={() => setPidiendo(false)} onDesbloqueado={() => { setPidiendo(false); onCambio() }} />}
  </>
}

function DialogoClave({ onCerrar, onDesbloqueado }: { onCerrar: () => void; onDesbloqueado: () => void }) {
  const [clave, setClave] = useState(''), [error, setError] = useState(''), [enviando, setEnviando] = useState(false)
  const tituloId = useId()
  useEffect(() => {
    const escape = (evento: KeyboardEvent) => { if (evento.key === 'Escape') onCerrar() }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [onCerrar])
  const enviar = async (evento: FormEvent) => {
    evento.preventDefault(); if (!clave || enviando) return
    setEnviando(true); setError('')
    const { data, error: errorRpc } = await supabase.rpc('desbloquear_costos_proveedor', { p_contrasena: clave })
    setClave(''); setEnviando(false)
    const r = data as { ok?: boolean; codigo?: string; restantes?: number } | null
    if (!errorRpc && r?.ok) { onDesbloqueado(); return }
    setError(errorRpc ? (errorRpc.code === '42501' ? 'Sólo un Admin activo puede ver costos.' : 'No fue posible verificar la contraseña.')
      : `${MENSAJES[r?.codigo || ''] || 'No fue posible verificar la contraseña.'}${r?.codigo === 'INCORRECTA' && r.restantes ? ` Intentos restantes: ${r.restantes}.` : ''}`)
  }
  return createPortal(<div className="fl-product-details-backdrop" onMouseDown={(evento) => { if (evento.target === evento.currentTarget) onCerrar() }}>
    <form className="fl-product-details-dialog fl-costos-dialog" role="dialog" aria-modal="true" aria-labelledby={tituloId} onSubmit={(e) => void enviar(e)}>
      <button type="button" className="fl-product-details-close" onClick={onCerrar} aria-label="Cerrar"><X /></button>
      <h3 id={tituloId}>Ver costos de proveedor</h3>
      <p>Los costos se mostrarán durante 15 minutos en esta sesión.</p>
      <label>Contraseña<input type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="off" autoFocus maxLength={200} required /></label>
      {error && <p className="fl-supplier-error" role="alert"><AlertTriangle />{error}</p>}
      <button type="submit" disabled={!clave || enviando}><Eye size={17} />{enviando ? 'Verificando…' : 'Mostrar costos'}</button>
    </form>
  </div>, document.body)
}
