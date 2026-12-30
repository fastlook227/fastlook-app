import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerOpenAI } from '@/lib/openai'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'
import { registrarConsumo, leerEstado } from '@/lib/vision/presupuesto'
import { ErrorModeloVision, exigirModeloVision, identificarImagen } from '@/lib/vision/identificar'
import { candidatosPorObservacion, type CandidatoVision } from '@/lib/vision/matching'
import { compararVisualmente } from '@/lib/vision/comparacionVisual'
import { EmbeddingNoConfigurado, generarEmbeddingImagen, proveedorConfigurado } from '@/lib/vision/embeddingImagen'
import { buscarPorEmbedding } from '@/lib/vision/indiceVisual'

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

    const compararVisual = form.get('comparar_visual') === '1'
    const modoVisualIndice = form.get('modo_visual_indice') === '1'

    const comienzo = Date.now()
    const bytesImagen = Buffer.from(await imagen.arrayBuffer())
    const base64 = bytesImagen.toString('base64')
    const observacion = await identificarImagen(obtenerOpenAI(), base64, imagen.type, modelo, { signal: abort.signal })

    // El matching usa el token del usuario → respeta RLS. La IA ya se cobró; no se reintenta.
    const clienteUsuario = clienteSupabaseUsuario(request)
    const { candidatos: candidatosTextuales, termino_textual_usado, ambiguo } = await candidatosPorObservacion({ cliente: clienteUsuario, observacion, pistas, rol: perfil.rol })

    // Búsqueda visual global por embeddings (opt-in). Se añade a los candidatos textuales, deduplicando por producto_id.
    // Si el proveedor no está configurado o la migración no está aplicada, se sigue con textuales y se avisa en diagnostico.
    let candidatosIniciales: CandidatoVision[] = candidatosTextuales
    const indiceDiag: { solicitado: boolean; proveedor: string; estado: 'ejecutado' | 'omitido_sin_proveedor' | 'omitido_sin_indice' | 'sin_resultados' | 'error'; vecinos_encontrados: number; motivo: string | null } = {
      solicitado: modoVisualIndice, proveedor: proveedorConfigurado(), estado: 'omitido_sin_proveedor', vecinos_encontrados: 0, motivo: null,
    }
    if (modoVisualIndice) {
      if (proveedorConfigurado() === 'none') {
        indiceDiag.estado = 'omitido_sin_proveedor'
        indiceDiag.motivo = 'VISION_EMBEDDING_PROVIDER no configurado.'
      } else {
        try {
          const emb = await generarEmbeddingImagen(bytesImagen, imagen.type)
          const resultado = await buscarPorEmbedding(clienteUsuario, emb.vector, 5, perfil.rol)
          if (resultado.ok) {
            indiceDiag.estado = 'ejecutado'
            indiceDiag.vecinos_encontrados = resultado.candidatos.length
            const yaEstaban = new Set(candidatosTextuales.map((c) => c.producto.id))
            const nuevos = resultado.candidatos.filter((c) => !yaEstaban.has(c.producto.id))
            candidatosIniciales = [...candidatosTextuales, ...nuevos].slice(0, 5)
          } else {
            indiceDiag.estado = resultado.motivo === 'no_instalado' ? 'omitido_sin_indice' : resultado.motivo === 'sin_resultados' ? 'sin_resultados' : 'error'
            indiceDiag.motivo = resultado.mensaje
          }
        } catch (e) {
          indiceDiag.estado = e instanceof EmbeddingNoConfigurado ? 'omitido_sin_proveedor' : 'error'
          indiceDiag.motivo = e instanceof Error ? e.message : 'fallo desconocido'
        }
      }
    }

    // Comparación visual opt-in: segunda llamada multimodal con las fotos de los candidatos. Consumo adicional registrado
    // atómicamente; si el presupuesto no permite, la lista se devuelve sin re-ranking visual y con aviso explícito.
    let candidatos = candidatosIniciales
    let presupuestoFinal = registro.estado
    let comparacionVisualEjecutada = false
    let avisoComparacion: string | null = null
    const candidatosConImagen = candidatosIniciales.filter((c) => !!c.imagen_url).length
    // Diagnóstico seguro: cuántas imágenes de candidatos existían, cuántas se compararon, por qué se omitió. Sin claves.
    const diagnosticoVisual: { solicitado: boolean; candidatos_total: number; candidatos_con_imagen: number; imagenes_comparadas: number; resultado: 'ejecutada' | 'omitida_sin_fotos' | 'omitida_presupuesto' | 'omitida_no_solicitada' | 'error'; motivo: string | null } = {
      solicitado: compararVisual, candidatos_total: candidatosIniciales.length, candidatos_con_imagen: candidatosConImagen,
      imagenes_comparadas: 0, resultado: 'omitida_no_solicitada', motivo: null,
    }
    if (compararVisual && candidatosConImagen === 0) {
      diagnosticoVisual.resultado = 'omitida_sin_fotos'
      diagnosticoVisual.motivo = 'Ningún candidato del inventario tiene foto cargada.'
    }
    if (compararVisual && candidatosConImagen > 0) {
      const registroVisual = await registrarConsumo(clienteAdmin, perfil.id, modelo)
      if (!registroVisual.ok) {
        avisoComparacion = `La comparación visual no se ejecutó: ${registroVisual.mensaje}`
        diagnosticoVisual.resultado = 'omitida_presupuesto'
        diagnosticoVisual.motivo = registroVisual.mensaje
      } else {
        try {
          candidatos = await compararVisualmente(obtenerOpenAI(), base64, imagen.type, candidatosIniciales, modelo, { signal: abort.signal })
          comparacionVisualEjecutada = true
          presupuestoFinal = registroVisual.estado
          diagnosticoVisual.resultado = 'ejecutada'
          diagnosticoVisual.imagenes_comparadas = Math.min(candidatosConImagen, 5)
        } catch (e) {
          avisoComparacion = 'La comparación visual falló; se muestran los candidatos originales.'
          console.error('Comparación visual falló:', { nombre: e instanceof Error ? e.name : 'desconocido', mensaje: e instanceof Error ? e.message : 'sin mensaje' })
          presupuestoFinal = registroVisual.estado
          diagnosticoVisual.resultado = 'error'
          diagnosticoVisual.motivo = 'Fallo al comparar visualmente las fotos.'
        }
      }
    }
    const latenciaMs = Date.now() - comienzo

    const avisoBase = ambiguo
      ? 'Un mismo código apunta a dos productos distintos (código de barras de uno es el código interno de otro). Confirma visualmente antes de agregar a cualquier operación.'
      : candidatos.length === 0
        ? 'No encontramos una coincidencia confiable en el inventario registrado.'
        : candidatos[0]?.puntaje === 1
          ? null
          : 'Coincidencias por semejanza: verifica con el código real antes de confirmar.'

    return responder({
      ok: true,
      observacion,
      candidatos,
      ambiguo,
      modelo,
      latencia_ms: latenciaMs,
      termino_textual_usado,
      comparacion_visual_ejecutada: comparacionVisualEjecutada,
      diagnostico_visual: diagnosticoVisual,
      indice_visual: indiceDiag,
      presupuesto: presupuestoFinal,
      aviso: [avisoBase, avisoComparacion].filter(Boolean).join(' · ') || null,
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
