import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerOpenAI } from '@/lib/openai'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'
import { registrarConsumo } from '@/lib/vision/presupuesto'
import { exigirModeloVision } from '@/lib/vision/identificar'
import { proponerAccion } from '@/lib/vision/asistenteAdmin'

// FAST LOOK AI V5.1 · asistente administrativo.
// POST con {mensaje, historial?} → devuelve una propuesta estructurada (no ejecuta).
// Resuelve además candidatos reales (empleado, producto) por nombre para que la UI elija si hay ambigüedad.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const TIEMPO_MAXIMO_MS = 25_000
const responder = (cuerpo: Record<string, unknown>, status = 200) => NextResponse.json(cuerpo, { status })

const CuerpoSchema = z.object({
  mensaje: z.string().trim().min(1).max(600),
  historial: z.array(z.object({
    rol: z.enum(['usuario', 'asistente']),
    texto: z.string().max(2000),
  })).max(20).optional(),
})

export async function POST(request: Request) {
  const abort = new AbortController()
  const tmo = setTimeout(() => abort.abort(), TIEMPO_MAXIMO_MS)
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'El asistente administrativo es sólo para el administrador.' }, 403)

    const modelo = exigirModeloVision(process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini')

    // Presupuesto: cuenta como una llamada estándar al mismo pool de visión.
    const clienteAdmin = obtenerSupabaseAdmin()
    const registro = await registrarConsumo(clienteAdmin, perfil.id, modelo)
    if (!registro.ok) {
      if (registro.motivo === 'no_instalado') return responder({ ok: false, mensaje: registro.mensaje }, 503)
      if (registro.motivo === 'tope' || registro.motivo === 'rate_limit') return responder({ ok: false, mensaje: registro.mensaje, presupuesto: registro.estado }, 429)
      return responder({ ok: false, mensaje: registro.mensaje }, 500)
    }

    const parse = CuerpoSchema.safeParse(await request.json().catch(() => null))
    if (!parse.success) return responder({ ok: false, mensaje: 'Entrada no válida.' }, 400)
    const { mensaje, historial = [] } = parse.data

    const propuesta = await proponerAccion(obtenerOpenAI(), mensaje, historial, modelo, { signal: abort.signal })

    // Resolver nombres textuales contra la base. Nunca inventamos UUIDs: devolvemos candidatos y la UI elige.
    const clienteUsuario = clienteSupabaseUsuario(request)
    const resolucion: { empleado?: Array<{ id: string; nombre: string; rol: string; activo: boolean }>; producto?: Array<{ id: string; nombre: string; codigo: string }> } = {}

    if (propuesta.intencion === 'crear_tarea') {
      const { data: empleados } = await clienteUsuario.from('usuarios')
        .select('id, nombre, rol, activo').ilike('nombre', `%${propuesta.argumentos.responsable_nombre}%`).limit(5)
      resolucion.empleado = (empleados as Array<{ id: string; nombre: string; rol: string; activo: boolean }> | null) || []
      if (propuesta.argumentos.producto_pista) {
        const { data: productos } = await clienteUsuario.from('productos')
          .select('id, nombre, codigo').ilike('nombre', `%${propuesta.argumentos.producto_pista}%`).limit(5)
        resolucion.producto = (productos as Array<{ id: string; nombre: string; codigo: string }> | null) || []
      }
    } else if (propuesta.intencion === 'guardar_conocimiento') {
      const { data: productos } = await clienteUsuario.from('productos')
        .select('id, nombre, codigo').ilike('nombre', `%${propuesta.argumentos.producto_pista}%`).limit(5)
      resolucion.producto = (productos as Array<{ id: string; nombre: string; codigo: string }> | null) || []
    } else if (propuesta.intencion === 'consulta_tareas' && propuesta.argumentos.responsable_nombre) {
      const { data: empleados } = await clienteUsuario.from('usuarios')
        .select('id, nombre, rol, activo').ilike('nombre', `%${propuesta.argumentos.responsable_nombre}%`).limit(5)
      resolucion.empleado = (empleados as Array<{ id: string; nombre: string; rol: string; activo: boolean }> | null) || []
    }

    return responder({ ok: true, propuesta, resolucion, presupuesto: registro.estado })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    if (error instanceof Error && error.name === 'AbortError') return responder({ ok: false, mensaje: 'El asistente tardó demasiado.' }, 504)
    if (error instanceof z.ZodError) return responder({ ok: false, mensaje: 'La IA devolvió una propuesta no válida.' }, 502)
    console.error('Asistente admin:', { nombre: error instanceof Error ? error.name : 'desc', mensaje: error instanceof Error ? error.message : 'sin mensaje' })
    return responder({ ok: false, mensaje: 'No se pudo procesar la orden.' }, 500)
  } finally {
    clearTimeout(tmo)
  }
}
