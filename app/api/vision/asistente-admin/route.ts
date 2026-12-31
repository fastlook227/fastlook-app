import { NextResponse } from 'next/server'
import OpenAI from 'openai'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerOpenAI } from '@/lib/openai'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'
import { registrarConsumo } from '@/lib/vision/presupuesto'
import { ErrorModeloVision, exigirModeloVision } from '@/lib/vision/identificar'
import { proponerAccion } from '@/lib/vision/asistenteAdmin'
import { buscarPorNombre, listarEmpleados, type EmpleadoDirectorio } from '@/lib/vision/directorioEmpleados'
import { buscarProductosAsistente } from '@/lib/vision/buscadorAsistente'
import { refinarCoincidencias } from '@/lib/vision/refinarCoincidenciasProducto'
import { obtenerConocimientoRelacionado, resumirConocimiento, type ConocimientoRelacionado } from '@/lib/vision/memoriaConocimiento'

interface CandidatoProductoChat { id: string; nombre: string; codigo: string; precio: number; existencia: number; ubicacion: string; categoria: string; imagen_url: string | null; motivo: string; puntaje: number; calidad: 'exacto' | 'confiable' | 'posible'; preseleccion_segura: boolean }

// Logging seguro: nombre + mensaje acotado + status/code cuando venga de OpenAI. Nunca stack, nunca body.
// `etapa` ayuda a distinguir qué paso falló sin filtrar entrada del usuario.
function registrarFallo(etapa: string, usuarioId: string | null, error: unknown) {
  const base = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'error_desconocido')
  const info: Record<string, unknown> = {
    etapa, usuario_id: usuarioId ? `${usuarioId.slice(0, 8)}…` : null,
    nombre: base.name, mensaje: (base.message || '').slice(0, 300),
  }
  if (error instanceof OpenAI.APIError) {
    info.openai_status = error.status
    info.openai_code = (error as { code?: unknown }).code ?? null
    info.openai_tipo = (error as { type?: unknown }).type ?? null
  }
  console.error('Asistente admin:', info)
  return { codigo: `${etapa}:${base.name}` }
}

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
  let usuarioId: string | null = null
  let etapa: 'auth' | 'modelo' | 'presupuesto' | 'entrada' | 'ia' | 'resolucion' | 'otros' = 'auth'
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    usuarioId = perfil.id
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'El asistente administrativo es sólo para el administrador.' }, 403)

    etapa = 'modelo'
    const modelo = exigirModeloVision(process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini')

    // Presupuesto: cuenta como una llamada estándar al mismo pool de visión.
    etapa = 'presupuesto'
    const clienteAdmin = obtenerSupabaseAdmin()
    const registro = await registrarConsumo(clienteAdmin, perfil.id, modelo)
    if (!registro.ok) {
      if (registro.motivo === 'no_instalado') return responder({ ok: false, mensaje: registro.mensaje }, 503)
      if (registro.motivo === 'tope' || registro.motivo === 'rate_limit') return responder({ ok: false, mensaje: registro.mensaje, presupuesto: registro.estado }, 429)
      return responder({ ok: false, mensaje: registro.mensaje }, 500)
    }

    etapa = 'entrada'
    const parse = CuerpoSchema.safeParse(await request.json().catch(() => null))
    if (!parse.success) return responder({ ok: false, mensaje: 'Entrada no válida.' }, 400)
    const { mensaje, historial = [] } = parse.data

    etapa = 'ia'
    const propuesta = await proponerAccion(obtenerOpenAI(), mensaje, historial, modelo, { signal: abort.signal })

    // Resolver nombres textuales contra la base. Nunca inventamos UUIDs: devolvemos candidatos y la UI elige.
    // EMPLEADOS: RPC obtener_panel_checkin (SECURITY DEFINER) — misma fuente que Check In. Esto evita la trampa
    // anterior donde `from('usuarios').ilike(...)` devolvía [] porque la RLS de public.usuarios sólo deja leer
    // la fila propia; Kaminari existía pero el Admin no podía verla desde el navegador.
    etapa = 'resolucion'
    const clienteUsuario = clienteSupabaseUsuario(request)
    const resolucion: {
      empleado?: EmpleadoDirectorio[]; producto?: CandidatoProductoChat[]; aviso_empleado?: string
      conocimiento?: ConocimientoRelacionado | null
      conocimiento_resumen?: string
      productos?: CandidatoProductoChat[]
    } = {}

    const resolverEmpleado = async (pista: string) => {
      const directorio = await listarEmpleados(clienteUsuario)
      if (!directorio.ok) { resolucion.aviso_empleado = directorio.mensaje; return [] }
      return buscarPorNombre(directorio.empleados, pista, 5)
    }

    // V5.1.4: buscador propio del asistente (sin cutoff duro del POS) + refinador con reglas de identidad.
    // Resuelve plural/singular ("filtros de aceite" → FL-0799) y sinónimos de refacciones (grips→puño,
    // cubremanos→protector, farola→faro). POS/Venta/Inventario siguen usando buscarProductos sin cambios.
    const resolverProducto = async (pista: string): Promise<CandidatoProductoChat[]> => {
      const crudos = await buscarProductosAsistente(pista, perfil.rol, clienteUsuario)
      const { confiables, posibles } = refinarCoincidencias(pista, crudos)
      // Prioridad: confiables primero; si hay al menos uno, no mezclamos posibles. Si no hay, mostramos posibles como sugerencia secundaria.
      const elegidos = confiables.length > 0 ? confiables.slice(0, 10) : posibles.slice(0, 5)
      if (elegidos.length === 0) return []
      const ids = elegidos.map((c) => c.producto.id)
      const { data: fotos } = await clienteUsuario.from('productos').select('id, imagen_url, imagen_thumbnail_url').in('id', ids)
      const mapa = new Map(((fotos as Array<{ id: string; imagen_url: string | null; imagen_thumbnail_url: string | null }> | null) || []).map((f) => [f.id, f.imagen_thumbnail_url || f.imagen_url]))
      // Preselección segura: sólo si hay EXACTAMENTE UN candidato y es por código exacto.
      const soloUnoExacto = elegidos.length === 1 && elegidos[0].calidad === 'exacto'
      return elegidos.map((c) => ({
        id: c.producto.id, nombre: c.producto.nombre, codigo: c.producto.codigo,
        precio: c.producto.precio, existencia: c.producto.existencia,
        ubicacion: c.producto.ubicacion, categoria: c.producto.categoria,
        imagen_url: mapa.get(c.producto.id) ?? null,
        motivo: c.motivoCoincidencia, puntaje: c.puntaje,
        calidad: c.calidad,
        preseleccion_segura: c.preseleccion_segura && soloUnoExacto,
      }))
    }

    if (propuesta.intencion === 'crear_tarea') {
      resolucion.empleado = await resolverEmpleado(propuesta.argumentos.responsable_nombre)
      if (propuesta.argumentos.producto_pista) {
        resolucion.producto = await resolverProducto(propuesta.argumentos.producto_pista)
      }
    } else if (propuesta.intencion === 'guardar_conocimiento') {
      resolucion.producto = await resolverProducto(propuesta.argumentos.producto_pista)
    } else if (propuesta.intencion === 'consulta_tareas' && propuesta.argumentos.responsable_nombre) {
      resolucion.empleado = await resolverEmpleado(propuesta.argumentos.responsable_nombre)
    } else if (propuesta.intencion === 'consultar_conocimiento') {
      // Resuelve el producto, y si hay EXACTAMENTE uno confiable, carga su conocimiento aprobado.
      // Si hay varios, se devuelven candidatos y la UI deja elegir.
      resolucion.producto = await resolverProducto(propuesta.argumentos.producto_pista)
      const uno = resolucion.producto?.length === 1 ? resolucion.producto[0] : null
      if (uno) {
        const mem = await obtenerConocimientoRelacionado(clienteUsuario, uno.id)
        if (mem.ok) {
          resolucion.conocimiento = mem.datos
          resolucion.conocimiento_resumen = resumirConocimiento(mem.datos)
        } else {
          resolucion.conocimiento = null
          resolucion.conocimiento_resumen = mem.mensaje
        }
      }
    } else if (propuesta.intencion === 'buscar_productos') {
      resolucion.productos = await resolverProducto(propuesta.argumentos.termino)
    }

    return responder({ ok: true, propuesta, resolucion, presupuesto: registro.estado })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    if (error instanceof ErrorModeloVision) {
      const info = registrarFallo('modelo', usuarioId, error)
      return responder({ ok: false, mensaje: 'Configuración del servidor: modelo de visión no permitido.', ...info }, 500)
    }
    if (error instanceof Error && error.name === 'AbortError') {
      const info = registrarFallo(etapa, usuarioId, error)
      return responder({ ok: false, mensaje: 'El asistente tardó demasiado.', ...info }, 504)
    }
    if (error instanceof z.ZodError) {
      const info = registrarFallo('ia', usuarioId, error)
      return responder({ ok: false, mensaje: 'La IA devolvió una propuesta no válida.', ...info }, 502)
    }
    if (error instanceof OpenAI.APIError) {
      const info = registrarFallo('ia', usuarioId, error)
      // 400 del modelo (schema rechazado, prompt inválido) no es error del cliente final; respondemos 502.
      if (error.status === 429) return responder({ ok: false, mensaje: 'OpenAI rechazó por rate limit; intenta de nuevo.', ...info }, 429)
      if (error.status && error.status >= 400 && error.status < 500) return responder({ ok: false, mensaje: 'La IA rechazó la petición. Reporta este código al administrador.', ...info }, 502)
      return responder({ ok: false, mensaje: 'La IA no está disponible ahora.', ...info }, 502)
    }
    const info = registrarFallo(etapa, usuarioId, error)
    return responder({ ok: false, mensaje: 'No se pudo procesar la orden.', ...info }, 500)
  } finally {
    clearTimeout(tmo)
  }
}
