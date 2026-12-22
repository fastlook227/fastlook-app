import { ChevronRight } from 'lucide-react'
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

// Foto del compartimiento oculta por decisión del dueño: sin UI para subir, editar ni ver. Los datos (foto_ruta/miniatura_ruta) y el storage se conservan.
export function FotoUbicacion(_props: { ubicacion: Ubicacion; grande?: boolean }) {
  return null
}

export function RutaUbicacion({ indice, id, onIr }: { indice: IndiceUbicaciones; id: string; onIr?: (id: string | null) => void }) {
  return <nav className="fl-ubi-ruta" aria-label="Ruta de la ubicación">{rutaUbicacion(indice, id).map((u, i) => <span key={u.id}>{i > 0 && <ChevronRight aria-hidden />}{onIr ? <button type="button" onClick={() => onIr(u.id)}>{u.codigo}</button> : <b>{u.codigo}</b>}</span>)}</nav>
}
