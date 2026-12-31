import { NextResponse } from 'next/server'
import OpenAI from 'openai'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerOpenAI } from '@/lib/openai'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'
import { ErrorModeloVision, exigirModeloVision } from '@/lib/vision/identificar'
import { proponerAccion } from '@/lib/vision/asistenteAdmin'
import { buscarProductosAsistente } from '@/lib/vision/buscadorAsistente'
import { refinarCoincidencias } from '@/lib/vision/refinarCoincidenciasProducto'
import { obtenerConocimientoRelacionado, resumirConocimiento, type ConocimientoRelacionado } from '@/lib/vision/memoriaConocimiento'
import { confirmar as confirmarPresupuesto, leerEstado as leerEstadoPresupuesto, liberar as liberarPresupuesto, reservar as reservarPresupuesto } from '@/lib/vision/presupuestoV52'

// FAST LOOK AI V5.2 P3 · Asistente para vendedores.
// SÓLO LECTURA. Reutiliza el motor de intenciones de asistenteAdmin pero rechaza intenciones
// que mutan (crear_tarea, guardar_conocimiento). Nunca devuelve costo. Presupuesto V5.2 pool='chat'
// con reserve → confirm/release.

interface CandidatoProductoVendedor { id: string; nombre: string; codigo: string; precio: number; existencia: number; ubicacion: string; categoria: string; imagen_url: string | null; motivo: string; puntaje: number; calidad: 'exacto' | 'confiable' | 'posible' }

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const TIEMPO_MAXIMO_MS = 25_000
const USD_POR_LLAMADA_CHAT = 0.002 // gpt-4o-mini es barato; reserva conservadora para presupuesto V5.2.
const responder = (cuerpo: Record<string, unknown>, status = 200) => NextResponse.json(cuerpo, { status })

const CuerpoSchema = z.object({
  mensaje: z.string().trim().min(1).max(600),
  historial: z.array(z.object({ rol: z.enum(['usuario', 'asistente']), texto: z.string().max(2000) })).max(20).optional(),
})

const INTENCIONES_PERMITIDAS = new Set(['consulta_tareas', 'consulta_libre', 'consultar_conocimiento', 'buscar_productos', 'no_entendido'])

function registrarFallo(etapa: string, usuarioId: string | null, error: unknown) {
  const base = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'error_desconocido')
  const info: Record<string, unknown> = {
    etapa, usuario_id: usuarioId ? `${usuarioId.slice(0, 8)}…` : null,
    nombre: base.name, mensaje: (base.message || '').slice(0, 300),
  }
  if (error instanceof OpenAI.APIError) {
    info.openai_status = error.status
    info.openai_code = (error as { code?: unknown }).code ?? null
  }
  console.error('Asistente vendedor:', info)
  return { codigo: `${etapa}:${base.name}` }
}

export async function POST(request: Request) {
  const abort = new AbortController()
  const tmo = setTimeout(() => abort.abort(), TIEMPO_MAXIMO_MS)
  let usuarioId: string | null = null
  let etapa: 'auth' | 'modelo' | 'presupuesto' | 'entrada' | 'ia' | 'resolucion' | 'otros' = 'auth'
  let reservaId: string | null = null
  const clienteAdmin = obtenerSupabaseAdmin()

  try {
    const perfil = await obtenerPerfilAutenticado(request)
    usuarioId = perfil.id
    // Vendedor y Admin pueden usar esta vista. (Admin tiene su propia vista, pero no restringimos.)
    // Cajero, por ahora, también lee; el FILTRO real son las intenciones read-only.

    etapa = 'modelo'
    const modelo = exigirModeloVision(process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini')

    etapa = 'presupuesto'
    const reserva = await reservarPresupuesto(clienteAdmin, 'chat', USD_POR_LLAMADA_CHAT, modelo)
    if (!reserva.ok) {
      if (reserva.motivo === 'tope') return responder({ ok: false, mensaje: reserva.mensaje }, 429)
      if (reserva.motivo === 'no_instalado') return responder({ ok: false, mensaje: reserva.mensaje }, 503)
      return responder({ ok: false, mensaje: reserva.mensaje }, 500)
    }
    reservaId = reserva.reserva_id

    etapa = 'entrada'
    const parse = CuerpoSchema.safeParse(await request.json().catch(() => null))
    if (!parse.success) {
      await liberarPresupuesto(clienteAdmin, reservaId); reservaId = null
      return responder({ ok: false, mensaje: 'Entrada no válida.' }, 400)
    }
    const { mensaje, historial = [] } = parse.data

    etapa = 'ia'
    const propuestaCruda = await proponerAccion(obtenerOpenAI(), mensaje, historial, modelo, { signal: abort.signal })

    // FILTRO: convertir intenciones no permitidas en 'no_entendido'. Esto protege aunque el
    // modelo decida crear una tarea; la mutación nunca pasa del motor de intenciones al servidor.
    const propuesta = INTENCIONES_PERMITIDAS.has(propuestaCruda.intencion)
      ? propuestaCruda
      : { intencion: 'no_entendido' as const, resumen: propuestaCruda.resumen, argumentos: { razon: 'Esa acción requiere permisos de administrador.' }, pide_confirmacion: false as const }

    etapa = 'resolucion'
    const clienteUsuario = clienteSupabaseUsuario(request)
    const resolucion: { productos?: CandidatoProductoVendedor[]; conocimiento?: ConocimientoRelacionado | null; conocimiento_resumen?: string } = {}

    const resolverProducto = async (pista: string): Promise<CandidatoProductoVendedor[]> => {
      // IMPORTANTE: el rol pasado es 'Vendedor' para que presentar() NO incluya el costo.
      const crudos = await buscarProductosAsistente(pista, 'Vendedor', clienteUsuario)
      const { confiables, posibles } = refinarCoincidencias(pista, crudos)
      const elegidos = confiables.length > 0 ? confiables.slice(0, 10) : posibles.slice(0, 5)
      if (elegidos.length === 0) return []
      const ids = elegidos.map((c) => c.producto.id)
      const { data: fotos } = await clienteUsuario.from('productos').select('id, imagen_url, imagen_thumbnail_url').in('id', ids)
      const mapa = new Map(((fotos as Array<{ id: string; imagen_url: string | null; imagen_thumbnail_url: string | null }> | null) || []).map((f) => [f.id, f.imagen_thumbnail_url || f.imagen_url]))
      return elegidos.map((c) => ({
        id: c.producto.id, nombre: c.producto.nombre, codigo: c.producto.codigo,
        precio: c.producto.precio, existencia: c.producto.existencia,
        ubicacion: c.producto.ubicacion, categoria: c.producto.categoria,
        imagen_url: mapa.get(c.producto.id) ?? null,
        motivo: c.motivoCoincidencia, puntaje: c.puntaje, calidad: c.calidad,
      }))
    }

    if (propuesta.intencion === 'consultar_conocimiento') {
      resolucion.productos = await resolverProducto(propuesta.argumentos.producto_pista)
      const uno = resolucion.productos?.length === 1 ? resolucion.productos[0] : null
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

    // Confirmar con costo real. Para gpt-4o-mini sobre 600 tokens entrada + 900 salida ≈ $0.0008.
    await confirmarPresupuesto(clienteAdmin, reservaId, 0.0008)
    reservaId = null

    const presupuesto = await leerEstadoPresupuesto(clienteUsuario)
    return responder({ ok: true, propuesta, resolucion, presupuesto: presupuesto.ok ? presupuesto.estado : null })
  } catch (error) {
    if (reservaId) await liberarPresupuesto(clienteAdmin, reservaId)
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
      if (error.status === 429) return responder({ ok: false, mensaje: 'OpenAI rechazó por rate limit; intenta de nuevo.', ...info }, 429)
      return responder({ ok: false, mensaje: 'La IA no está disponible ahora.', ...info }, 502)
    }
    const info = registrarFallo(etapa, usuarioId, error)
    return responder({ ok: false, mensaje: 'No se pudo procesar la consulta.', ...info }, 500)
  } finally {
    clearTimeout(tmo)
  }
}
