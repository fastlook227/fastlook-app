import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'

// FAST LOOK AI V5 · tareas a empleados.
//  GET  (sin params)   → tareas visibles al usuario (propias; Admin ve todas) ordenadas por recientes.
//  POST                → Admin crea tarea. Valida responsable existe y está activo.
//  PATCH  ?id=…        → responsable o Admin cambia estado/observaciones. No cambia responsable.
//
// Notificaciones: hoy sólo quedan guardadas; integración WhatsApp / push es un paso aparte (ver reporte).
// NUNCA afirmar que el empleado fue notificado por sólo persistir la tarea.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const responder = (cuerpo: Record<string, unknown>, status = 200) => NextResponse.json(cuerpo, { status })

const CrearSchema = z.object({
  responsable_id: z.string().uuid(),
  // V5.1.2: producto_id (una tarea) o productos_ids[] (crea una tarea por producto). Si ambos vienen, productos_ids manda.
  // Si ninguno viene, la tarea es GENERAL (sin inventario) — la UI pide confirmación explícita de ese modo.
  producto_id: z.string().uuid().optional().nullable(),
  productos_ids: z.array(z.string().uuid()).min(1).max(20).optional(),
  ubicacion: z.string().trim().min(1).max(160).optional().nullable(),
  descripcion: z.string().trim().min(1).max(800),
  prioridad: z.enum(['baja', 'normal', 'alta']).optional(),
  fecha_limite: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  // Opt-in explícito: el Admin confirmó que la tarea no se asocia a ningún producto.
  es_general: z.boolean().optional(),
})

const PatchSchema = z.object({
  estado: z.enum(['pendiente', 'en_curso', 'completada', 'cancelada']).optional(),
  observaciones: z.string().max(2000).optional().nullable(),
  evidencia_url: z.string().url().max(500).optional().nullable(),
})

export async function GET(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    const url = new URL(request.url)
    const estado = url.searchParams.get('estado')
    const cliente = clienteSupabaseUsuario(request)

    let q = cliente.from('vision_tareas_empleados')
      .select('id,responsable_id,creador_id,producto_id,ubicacion,descripcion,prioridad,fecha_limite,estado,observaciones,evidencia_url,creada_at,actualizada_at,completada_at')
      .order('creada_at', { ascending: false }).limit(200)
    if (estado && ['pendiente', 'en_curso', 'completada', 'cancelada'].includes(estado)) q = q.eq('estado', estado)

    const { data, error } = await q
    if (error) {
      if (/relation .* does not exist|does not exist/i.test(error.message)) return responder({ ok: false, mensaje: 'Tareas no instaladas: aplica fastlook_ai_v5.sql.' }, 503)
      return responder({ ok: false, mensaje: `No se pudo leer: ${error.message}` }, 500)
    }
    return responder({ ok: true, tareas: data || [], rol: perfil.rol })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible consultar tareas.' }, 500)
  }
}

export async function POST(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'Solo el administrador puede asignar tareas.' }, 403)

    const raw = await request.json().catch(() => null)
    const parse = CrearSchema.safeParse(raw)
    if (!parse.success) return responder({ ok: false, mensaje: 'Datos no válidos.', detalles: parse.error.issues }, 400)
    const d = parse.data

    const admin = obtenerSupabaseAdmin()

    // Validar que el responsable existe y está activo.
    const { data: responsable, error: errorResp } = await admin.from('usuarios')
      .select('id, nombre, rol, activo').eq('id', d.responsable_id).maybeSingle()
    if (errorResp) return responder({ ok: false, mensaje: `No se pudo validar responsable: ${errorResp.message}` }, 500)
    if (!responsable || responsable.activo !== true) return responder({ ok: false, mensaje: 'Responsable no existe o está inactivo.' }, 400)

    // Normaliza a lista: si viene productos_ids (múltiples), una tarea por id. Si viene sólo producto_id,
    // lista de un elemento. Si ninguno y es_general=true, una tarea general (producto_id null).
    const ids = Array.isArray(d.productos_ids) && d.productos_ids.length > 0
      ? d.productos_ids
      : d.producto_id ? [d.producto_id] : []
    if (ids.length === 0 && d.es_general !== true) {
      return responder({ ok: false, mensaje: 'Falta producto. Si quieres una tarea general, envía es_general=true.' }, 400)
    }

    // Validar que los productos existan y estén activos (archivado != true). FK hace trabajo similar pero mensaje opaco.
    if (ids.length > 0) {
      const { data: productosEncontrados, error: errorProd } = await admin.from('productos')
        .select('id, archivado').in('id', ids)
      if (errorProd) return responder({ ok: false, mensaje: `No se pudo validar productos: ${errorProd.message}` }, 500)
      const encontrados = new Map(((productosEncontrados as Array<{ id: string; archivado: boolean | null }> | null) || []).map((p) => [p.id, p.archivado]))
      const faltantes = ids.filter((id) => !encontrados.has(id))
      const archivados = ids.filter((id) => encontrados.get(id) === true)
      if (faltantes.length > 0) return responder({ ok: false, mensaje: `Producto no encontrado: ${faltantes.join(', ')}. Pudo haberse eliminado entre la búsqueda y la confirmación.` }, 409)
      if (archivados.length > 0) return responder({ ok: false, mensaje: `Producto archivado: ${archivados.join(', ')}. No se crean tareas para productos archivados.` }, 409)
    }

    const base = {
      responsable_id: d.responsable_id,
      creador_id: perfil.id,
      ubicacion: d.ubicacion || null,
      descripcion: d.descripcion,
      prioridad: d.prioridad || 'normal',
      fecha_limite: d.fecha_limite || null,
    }
    const filas = ids.length > 0
      ? ids.map((pid) => ({ ...base, producto_id: pid }))
      : [{ ...base, producto_id: null }]
    const { data, error } = await admin.from('vision_tareas_empleados').insert(filas).select('id')
    if (error) return responder({ ok: false, mensaje: `No se pudo crear: ${error.message}` }, 500)
    // Nota: notificación externa NO se hizo. Sólo persistimos.
    return responder({ ok: true, ids: (data || []).map((r) => (r as { id: string }).id), notificado_externamente: false, responsable_nombre: responsable.nombre, tareas_creadas: filas.length, general: ids.length === 0 })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible crear la tarea.' }, 500)
  }
}

export async function PATCH(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    const id = new URL(request.url).searchParams.get('id')
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return responder({ ok: false, mensaje: 'id requerido.' }, 400)

    const raw = await request.json().catch(() => null)
    const parse = PatchSchema.safeParse(raw)
    if (!parse.success) return responder({ ok: false, mensaje: 'Datos no válidos.', detalles: parse.error.issues }, 400)

    const admin = obtenerSupabaseAdmin()
    // Verifica autoría: solo el responsable, el creador o Admin pueden tocar la tarea.
    const { data: tarea, error: errorBuscar } = await admin.from('vision_tareas_empleados')
      .select('responsable_id, creador_id').eq('id', id).maybeSingle()
    if (errorBuscar) return responder({ ok: false, mensaje: `No se pudo leer la tarea: ${errorBuscar.message}` }, 500)
    if (!tarea) return responder({ ok: false, mensaje: 'Tarea no encontrada.' }, 404)
    const autorizado = perfil.rol === 'Admin' || tarea.responsable_id === perfil.id || tarea.creador_id === perfil.id
    if (!autorizado) return responder({ ok: false, mensaje: 'Sin permiso sobre esta tarea.' }, 403)

    const cambios: Record<string, unknown> = { actualizada_at: new Date().toISOString() }
    if (parse.data.estado) {
      cambios.estado = parse.data.estado
      if (parse.data.estado === 'completada') cambios.completada_at = new Date().toISOString()
    }
    if (parse.data.observaciones !== undefined) cambios.observaciones = parse.data.observaciones
    if (parse.data.evidencia_url !== undefined) cambios.evidencia_url = parse.data.evidencia_url

    const { error } = await admin.from('vision_tareas_empleados').update(cambios).eq('id', id)
    if (error) return responder({ ok: false, mensaje: `No se pudo actualizar: ${error.message}` }, 500)
    return responder({ ok: true })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible actualizar la tarea.' }, 500)
  }
}
