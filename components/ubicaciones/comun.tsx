import { ChevronRight, ImageIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import type { Ubicacion } from '@/types/ubicaciones'
import { rutaUbicacion, type IndiceUbicaciones } from '@/utils/ubicaciones'

// Devuelve el resultado del RPC (objeto) si tuvo éxito, o null si falló.
export type OperarUbicaciones = (clave: string, payload: object, exito?: string) => Promise<Record<string, unknown> | null>

export const encabezadosUbicaciones = async (json = false) => {
  const { data } = await supabase.auth.getSession()
  if (!data.session?.access_token) throw new Error('Tu sesión expiró. Inicia sesión nuevamente.')
  return { Authorization: `Bearer ${data.session.access_token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) }
}

export function FotoUbicacion({ ubicacion, grande = false }: { ubicacion: Ubicacion; grande?: boolean }) {
  const src = grande ? ubicacion.foto_url || ubicacion.miniatura_url : ubicacion.miniatura_url || ubicacion.foto_url
  return <div className={`fl-ubi-foto${grande ? ' grande' : ''}`}>{src ? <img src={src} alt={`Foto de ${ubicacion.codigo} · ${ubicacion.nombre}`} loading="lazy" /> : <span><ImageIcon /><small>Sin foto</small></span>}</div>
}

export function RutaUbicacion({ indice, id, onIr }: { indice: IndiceUbicaciones; id: string; onIr?: (id: string | null) => void }) {
  return <nav className="fl-ubi-ruta" aria-label="Ruta de la ubicación">{rutaUbicacion(indice, id).map((u, i) => <span key={u.id}>{i > 0 && <ChevronRight aria-hidden />}{onIr ? <button type="button" onClick={() => onIr(u.id)}>{u.codigo}</button> : <b>{u.codigo}</b>}</span>)}</nav>
}
