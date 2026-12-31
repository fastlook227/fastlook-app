import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'

// FAST LOOK AI V5 · Conocimiento de ventas.
//  GET  ?producto_id=…    → entradas APROBADAS visibles a cualquier autenticado (RLS). Admin ve también borradores.
//  POST                   → crea/actualiza (solo Admin). Marca aprobado=true si viene del dueño.
//  DELETE ?id=…           → solo Admin.
// Validación en servidor (nunca confiamos en el cliente) y RLS como segunda capa.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const responder = (cuerpo: Record<string, unknown>, status = 200) => NextResponse.json(cuerpo, { status })

// V5.2 P3: producto_id OR categoria obligatorio (no ambos). fuente marca el tipo de origen.
const CuerpoSchema = z.object({
  id: z.string().uuid().optional(),
  producto_id: z.string().uuid().nullable().optional(),
  categoria: z.string().trim().min(1).max(120).nullable().optional(),
  titulo: z.string().trim().min(1).max(160),
  descripcion_venta: z.string().max(4000).optional().nullable(),
  beneficios: z.string().max(2000).optional().nullable(),
  caracteristicas: z.string().max(2000).optional().nullable(),
  compatibilidades: z.string().max(2000).optional().nullable(),
  preguntas_frecuentes: z.string().max(4000).optional().nullable(),
  objeciones: z.string().max(2000).optional().nullable(),
  respuestas_recomendadas: z.string().max(4000).optional().nullable(),
  instrucciones_instalacion: z.string().max(4000).optional().nullable(),
  venta_cruzada: z.string().max(2000).optional().nullable(),
  advertencias: z.string().max(2000).optional().nullable(),
  aprobado: z.boolean().optional(),
  archivado: z.boolean().optional(),
  fuente: z.enum(['kikeadmin', 'fabricante', 'proveedor', 'externa', 'hipotesis_ia']).optional(),
}).refine((d) => Boolean(d.producto_id) || Boolean(d.categoria), { message: 'producto_id o categoria es obligatorio' })

export async function GET(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    const url = new URL(request.url)
    const producto_id = url.searchParams.get('producto_id')
    if (!producto_id || !/^[0-9a-f-]{36}$/i.test(producto_id)) return responder({ ok: false, mensaje: 'producto_id requerido.' }, 400)

    const cliente = clienteSupabaseUsuario(request)
    const { data, error } = await cliente.from('vision_conocimiento_ventas')
      .select('id,titulo,descripcion_venta,beneficios,caracteristicas,compatibilidades,preguntas_frecuentes,objeciones,respuestas_recomendadas,instrucciones_instalacion,venta_cruzada,advertencias,aprobado,actualizado_at')
      .eq('producto_id', producto_id).order('actualizado_at', { ascending: false })
    if (error) {
      // Si la tabla no existe, lo reportamos claro sin exponer el mensaje crudo.
      if (/relation .* does not exist|does not exist/i.test(error.message)) return responder({ ok: false, mensaje: 'Conocimiento de ventas no instalado: aplica fastlook_ai_v5.sql.' }, 503)
      return responder({ ok: false, mensaje: `No se pudo leer: ${error.message}` }, 500)
    }
    return responder({ ok: true, entradas: data || [], rol: perfil.rol })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible consultar el conocimiento.' }, 500)
  }
}

export async function POST(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'Solo el administrador puede registrar conocimiento de ventas.' }, 403)

    const raw = await request.json().catch(() => null)
    const parse = CuerpoSchema.safeParse(raw)
    if (!parse.success) return responder({ ok: false, mensaje: 'Datos no válidos.', detalles: parse.error.issues }, 400)
    const d = parse.data

    const admin = obtenerSupabaseAdmin()
    const base = {
      ...d,
      aprobado: d.aprobado ?? true,
      autor_id: perfil.id,
      modificado_por: perfil.id,
      actualizado_at: new Date().toISOString(),
    }
    if (d.id) {
      // Snapshot de la versión previa antes de editar. Si la tabla de historial no existe, seguimos
      // sin fallar — la edición principal es la que importa.
      const { data: previa } = await admin.from('vision_conocimiento_ventas').select('*').eq('id', d.id).maybeSingle()
      const { data, error } = await admin.from('vision_conocimiento_ventas').update(base).eq('id', d.id).select('id').maybeSingle()
      if (error) return responder({ ok: false, mensaje: `No se pudo actualizar: ${error.message}` }, 500)
      if (previa) {
        const accion = (base.archivado && !((previa as { archivado?: boolean }).archivado)) ? 'archivar' : 'editar'
        await admin.from('vision_conocimiento_historial').insert({
          entrada_id: d.id, snapshot: previa, autor_id: perfil.id, accion,
        })
      }
      return responder({ ok: true, id: data?.id })
    }
    const { data, error } = await admin.from('vision_conocimiento_ventas').insert(base).select('id').maybeSingle()
    if (error) return responder({ ok: false, mensaje: `No se pudo crear: ${error.message}` }, 500)
    if (data?.id) {
      await admin.from('vision_conocimiento_historial').insert({
        entrada_id: data.id, snapshot: { ...base, id: data.id }, autor_id: perfil.id, accion: 'crear',
      })
    }
    return responder({ ok: true, id: data?.id })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible guardar.' }, 500)
  }
}

export async function DELETE(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'Solo el administrador.' }, 403)
    const id = new URL(request.url).searchParams.get('id')
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return responder({ ok: false, mensaje: 'id requerido.' }, 400)
    const { error } = await obtenerSupabaseAdmin().from('vision_conocimiento_ventas').delete().eq('id', id)
    if (error) return responder({ ok: false, mensaje: `No se pudo eliminar: ${error.message}` }, 500)
    return responder({ ok: true })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible eliminar.' }, 500)
  }
}
