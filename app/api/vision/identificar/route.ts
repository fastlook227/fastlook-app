import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerOpenAI } from '@/lib/openai'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'
import { registrarConsumo, leerEstado } from '@/lib/vision/presupuesto'
import { ErrorModeloVision, exigirModeloVision, identificarImagen } from '@/lib/vision/identificar'
import { candidatosPorObservacion } from '@/lib/vision/matching'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TAMANO_MAXIMO_BYTES = 4 * 1024 * 1024
const TIPOS_PERMITIDOS = new Set(['image/jpeg', 'image/png', 'image/webp'])
const TIEMPO_MAXIMO_MS = 30_000

const PistasSchema = z.object({
  codigos: z.array(z.string().trim().min(1).max(64)).max(16).optional(),
  texto: z.string().max(2000).optional(),
}).partial()

const responder = (cuerpo: Record<string, unknown>, status = 200) => NextResponse.json(cuerpo, { status })

export async function POST(request: Request) {
  const abort = new AbortController()
  const temporizador = setTimeout(() => abort.abort(), TIEMPO_MAXIMO_MS)
  try {
    // Validación de modelo: nunca se toma del navegador; si OPENAI_VISION_MODEL es inválido, 500 explícito.
    let modelo: string
    try { modelo = exigirModeloVision(process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini') }
    catch (e) {
      if (e instanceof ErrorModeloVision) return responder({ ok: false, mensaje: `Configuración del servidor: ${e.message}` }, 500)
      throw e
    }

    const perfil = await obtenerPerfilAutenticado(request)

    // Presupuesto y rate-limit en Supabase (atómicos). Si la migración no está aplicada, se niega: no hay fallback silencioso.
    const clienteAdmin = obtenerSupabaseAdmin()
    const registro = await registrarConsumo(clienteAdmin, perfil.id, modelo)
    if (!registro.ok) {
      if (registro.motivo === 'no_instalado') return responder({ ok: false, mensaje: registro.mensaje }, 503)
      if (registro.motivo === 'rate_limit') return responder({ ok: false, mensaje: registro.mensaje, presupuesto: registro.estado }, 429)
      if (registro.motivo === 'tope') return responder({ ok: false, mensaje: registro.mensaje, presupuesto: registro.estado }, 429)
      return responder({ ok: false, mensaje: registro.mensaje }, 500)
    }

    const contentType = request.headers.get('content-type') || ''
    if (!contentType.startsWith('multipart/form-data')) return responder({ ok: false, mensaje: 'Se esperaba multipart/form-data.' }, 400)

    const form = await request.formData()
    const imagen = form.get('imagen')
    const pistasRaw = form.get('pistas')
    if (!(imagen instanceof Blob)) return responder({ ok: false, mensaje: 'Falta el archivo «imagen».' }, 400)
    if (imagen.size === 0 || imagen.size > TAMANO_MAXIMO_BYTES) return responder({ ok: false, mensaje: `La imagen debe pesar entre 1 B y ${TAMANO_MAXIMO_BYTES / 1024 / 1024} MB.` }, 413)
    if (!TIPOS_PERMITIDOS.has(imagen.type)) return responder({ ok: false, mensaje: 'Formato no permitido. Usa JPG, PNG o WebP.' }, 415)

    const pistasParse = PistasSchema.safeParse(typeof pistasRaw === 'string' && pistasRaw.trim() ? JSON.parse(pistasRaw) : {})
    if (!pistasParse.success) return responder({ ok: false, mensaje: 'Pistas no válidas.' }, 400)
    const pistas = pistasParse.data

    const comienzo = Date.now()
    const base64 = Buffer.from(await imagen.arrayBuffer()).toString('base64')
    const observacion = await identificarImagen(obtenerOpenAI(), base64, imagen.type, modelo, { signal: abort.signal })
    const latenciaMs = Date.now() - comienzo

    // El matching usa el token del usuario → respeta RLS. La IA ya se cobró; no se reintenta.
    const clienteUsuario = clienteSupabaseUsuario(request)
    const { candidatos, termino_textual_usado, ambiguo } = await candidatosPorObservacion({ cliente: clienteUsuario, observacion, pistas, rol: perfil.rol })

    return responder({
      ok: true,
      observacion,
      candidatos,
      ambiguo,
      modelo,
      latencia_ms: latenciaMs,
      termino_textual_usado,
      presupuesto: registro.estado,
      aviso: ambiguo
        ? 'Un mismo código apunta a dos productos distintos (código de barras de uno es el código interno de otro). Confirma visualmente antes de agregar a cualquier operación.'
        : candidatos.length === 0
          ? 'La IA extrajo información pero no hay coincidencias en el inventario. Pide confirmación humana antes de asumir identidad.'
          : candidatos[0]?.puntaje === 1
            ? null
            : 'Coincidencias por semejanza: verifica con el código real antes de confirmar.',
    })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    if (error instanceof Error && error.name === 'AbortError') return responder({ ok: false, mensaje: 'La identificación tardó demasiado. Intenta de nuevo con una foto más clara.' }, 504)
    if (error instanceof z.ZodError) return responder({ ok: false, mensaje: 'La IA devolvió un formato inesperado.' }, 502)
    console.error('Error visión FAST LOOK:', {
      nombre: error instanceof Error ? error.name : 'desconocido',
      mensaje: error instanceof Error ? error.message : 'sin mensaje',
      status: typeof error === 'object' && error && 'status' in error ? (error as { status?: unknown }).status : undefined,
    })
    return responder({ ok: false, mensaje: 'No fue posible identificar la imagen.' }, 500)
  } finally {
    clearTimeout(temporizador)
  }
}

// Diagnóstico ligero: estado del presupuesto para el usuario autenticado. No facturable.
export async function GET(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    const estado = await leerEstado(clienteSupabaseUsuario(request))
    return responder({ ok: true, instalado: estado !== null, presupuesto: estado, usuario: { id: perfil.id, rol: perfil.rol } })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible leer el estado de visión.' }, 500)
  }
}
