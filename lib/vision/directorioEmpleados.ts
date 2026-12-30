import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'

// Fuente ÚNICA de empleados para FAST LOOK AI: reutiliza la RPC obtener_panel_checkin que ya alimenta
// a Check In / Nómina. Es SECURITY DEFINER, exige Admin activo, y filtra activo=true + rol in (Admin,
// Vendedor). Así no dependemos de la RLS de public.usuarios (que limita la lectura a la propia fila).
//
// Si por cualquier motivo la RPC no está disponible o rechaza por permisos, devolvemos un motivo
// explícito en lugar de 500 silencioso.

export interface EmpleadoDirectorio {
  id: string
  nombre: string
  rol: 'Admin' | 'Vendedor'
  activo: boolean
  esta_en_checkin: boolean // siempre true hoy (viene del panel); se preserva por si el filtro cambia
}

export type ResultadoDirectorio =
  | { ok: true; empleados: EmpleadoDirectorio[] }
  | { ok: false; motivo: 'rpc_faltante' | 'permiso' | 'error'; mensaje: string }

const CODIGO_FUNCION_FALTANTE = 'PGRST202'

function normalizarTexto(x: string): string {
  return x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()
}

export async function listarEmpleados(cliente: SupabaseClient): Promise<ResultadoDirectorio> {
  const { data, error } = await cliente.rpc('obtener_panel_checkin')
  if (error) {
    if (error.code === CODIGO_FUNCION_FALTANTE) return { ok: false, motivo: 'rpc_faltante', mensaje: 'La RPC obtener_panel_checkin no está instalada en Supabase.' }
    // La RPC lanza 42501 cuando el usuario no es Admin activo. No es nuestro caso normal (ya validamos rol),
    // pero puede suceder si el usuario está marcado activo=false recién o si la base rechazó.
    const esPermiso = /admin/i.test(error.message) || (error as { code?: string }).code === '42501'
    return { ok: false, motivo: esPermiso ? 'permiso' : 'error', mensaje: `No se pudo leer el directorio de empleados: ${error.message}` }
  }
  // La RPC devuelve jsonb (array) — ya viene parseado por supabase-js.
  const filas = Array.isArray(data) ? data as Array<{ id: string; nombre: string; rol: string; activo: boolean }> : []
  const empleados: EmpleadoDirectorio[] = filas.map((f) => ({
    id: f.id, nombre: f.nombre || '',
    rol: f.rol === 'Admin' ? 'Admin' : 'Vendedor',
    activo: !!f.activo, esta_en_checkin: true,
  }))
  return { ok: true, empleados }
}

// Busca por una pista textual sin distinguir mayúsculas ni acentos. Prioridad:
//   1. Igualdad exacta normalizada (ej. "kaminari" == "Kaminari").
//   2. Nombre comienza con la pista.
//   3. Pista contenida en el nombre.
// Devuelve hasta `limite` candidatos, el mejor primero. Caso vacío → lista vacía.
export function buscarPorNombre(empleados: EmpleadoDirectorio[], pista: string, limite = 5): EmpleadoDirectorio[] {
  const p = normalizarTexto(pista)
  if (!p) return []
  const exactos: EmpleadoDirectorio[] = []
  const comienzan: EmpleadoDirectorio[] = []
  const contienen: EmpleadoDirectorio[] = []
  for (const e of empleados) {
    const n = normalizarTexto(e.nombre)
    if (!n) continue
    if (n === p) exactos.push(e)
    else if (n.startsWith(p)) comienzan.push(e)
    else if (n.includes(p)) contienen.push(e)
  }
  return [...exactos, ...comienzan, ...contienen].slice(0, limite)
}
