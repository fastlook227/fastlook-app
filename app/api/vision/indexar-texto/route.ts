import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'
import { EmbeddingTextoNoConfigurado, generarEmbeddingTextoLote, hashTexto, proveedorTextoConfigurado, textoProducto } from '@/lib/vision/embeddingTexto'
import { leerEstadoIndiceTexto } from '@/lib/vision/indiceTexto'
import { confirmar as confirmarPresupuesto, estimarCostoIndexadoTexto, leerEstado as leerEstadoPresupuesto, liberar as liberarPresupuesto, reservar as reservarPresupuesto } from '@/lib/vision/presupuestoV52'

// FAST LOOK Vision V5.2 · indexación incremental del índice SEMÁNTICO de TEXTO.
// Solo Admin. Procesa un lote pequeño por llamada para evitar timeouts de Vercel. Idempotente:
//   · Si el hash del texto representativo (nombre+código+tipo+proveedor) no cambió, salta.
//   · Upsert atómico vía RPC (service_role).
//   · Archivados quedan fuera.
// Si TEXTO_EMBEDDING_PROVIDER=none, responde 503 sin consumir nada.
//
// Costo estimado con OpenAI text-embedding-3-small: ~$0.00001 por producto. Catálogo de 2000 productos: <$0.05.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TIEMPO_MAXIMO_MS = 55_000
const LOTE_DEFAULT = 50
const LOTE_MAXIMO = 100

const CuerpoSchema = z.object({
  lote: z.number().int().min(1).max(LOTE_MAXIMO).optional(),
  forzar: z.boolean().optional(),
}).partial()

const responder = (cuerpo: Record<string, unknown>, status = 200) => NextResponse.json(cuerpo, { status })

export async function POST(request: Request) {
  const abort = new AbortController()
  const temporizador = setTimeout(() => abort.abort(), TIEMPO_MAXIMO_MS)
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'Solo administradores pueden ejecutar la indexación semántica.' }, 403)

    const proveedor = proveedorTextoConfigurado()
    if (proveedor === 'none') return responder({
      ok: false,
      mensaje: 'Proveedor de embeddings de texto no configurado. Define TEXTO_EMBEDDING_PROVIDER=openai antes de indexar.',
      proveedor,
    }, 503)

    const cuerpoRaw = await request.json().catch(() => ({}))
    const cuerpo = CuerpoSchema.safeParse(cuerpoRaw)
    if (!cuerpo.success) return responder({ ok: false, mensaje: 'Parámetros no válidos.' }, 400)
    const lote = cuerpo.data.lote ?? LOTE_DEFAULT
    const forzar = cuerpo.data.forzar ?? false

    const clienteAdmin = obtenerSupabaseAdmin()
    const clienteUsuario = clienteSupabaseUsuario(request)

    const { data: productos, error: errorProductos } = await clienteUsuario
      .from('productos')
      .select('id, nombre, codigo, tipo, proveedor, archivado')
      .not('archivado', 'eq', true)
      .limit(lote * 5)

    if (errorProductos) return responder({ ok: false, mensaje: `No se pudo leer productos: ${errorProductos.message}` }, 500)
    type Fila = { id: string; nombre: string | null; codigo: string | null; tipo: string | null; proveedor: string | null }
    const filas = (productos as Fila[] | null) || []

    const ids = filas.map((f) => f.id)
    const { data: existentes } = await clienteUsuario
      .from('vision_indice_texto_productos').select('producto_id, texto_hash').in('producto_id', ids)
    const indexados = new Map<string, string>()
    for (const e of (existentes as Array<{ producto_id: string; texto_hash: string }> | null) || []) indexados.set(e.producto_id, e.texto_hash)

    // Decidir qué filas van al lote según hash. Agrupamos textos para una sola llamada OpenAI.
    interface Pendiente { id: string; texto: string; hash: string }
    const pendientes: Pendiente[] = []
    let saltados = 0
    for (const fila of filas) {
      if (pendientes.length >= lote) break
      const texto = textoProducto(fila)
      if (!texto) { saltados++; continue }
      const hash = hashTexto(texto)
      if (!forzar && indexados.get(fila.id) === hash) { saltados++; continue }
      pendientes.push({ id: fila.id, texto, hash })
    }

    let actualizados = 0, fallidos = 0
    const errores: Array<{ producto_id: string; motivo: string }> = []
    let reservaId: string | null = null

    if (pendientes.length > 0) {
      // Reserva atómica de presupuesto V5.2 antes de llamar al proveedor.
      const usdEstimado = estimarCostoIndexadoTexto(pendientes.length)
      const reserva = await reservarPresupuesto(clienteAdmin, 'embeddings_texto', usdEstimado, 'openai/text-embedding-3-small')
      if (!reserva.ok) {
        if (reserva.motivo === 'tope') return responder({ ok: false, mensaje: reserva.mensaje, gasto_mes_usd: reserva.gasto_mes_usd }, 429)
        if (reserva.motivo === 'no_instalado') return responder({ ok: false, mensaje: reserva.mensaje }, 503)
        return responder({ ok: false, mensaje: reserva.mensaje }, 500)
      }
      reservaId = reserva.reserva_id

      try {
        const embs = await generarEmbeddingTextoLote(pendientes.map((p) => p.texto))
        for (let i = 0; i < pendientes.length; i++) {
          const p = pendientes[i]
          const emb = embs[i]
          const { error: errorUpsert } = await clienteAdmin.rpc('upsert_vision_indice_texto', {
            p_producto_id: p.id, p_texto_hash: p.hash, p_embedding: emb.vector,
            p_modelo: emb.modelo, p_version: emb.version, p_dim: emb.dim,
          })
          if (errorUpsert) { fallidos++; errores.push({ producto_id: p.id, motivo: `Upsert: ${errorUpsert.message}` }); continue }
          actualizados++
        }
        // Confirmar con el costo real estimado para los productos efectivamente procesados.
        const usdReal = estimarCostoIndexadoTexto(actualizados)
        await confirmarPresupuesto(clienteAdmin, reservaId, usdReal)
      } catch (error) {
        // Liberar reserva: no se consumió realmente porque la llamada al proveedor falló.
        await liberarPresupuesto(clienteAdmin, reservaId)
        if (error instanceof EmbeddingTextoNoConfigurado) throw error
        const mensaje = error instanceof Error ? error.message : 'error_desconocido'
        return responder({ ok: false, mensaje: `Falla del proveedor de embeddings: ${mensaje}` }, 502)
      }
    }

    const presupuesto = await leerEstadoPresupuesto(clienteUsuario)

    const estado = await leerEstadoIndiceTexto(clienteUsuario)
    return responder({
      ok: true, proveedor,
      lote_pedido: lote, procesados: pendientes.length, actualizados, saltados_sin_cambio: saltados, fallidos,
      errores: errores.slice(0, 20),
      estado: estado.ok ? estado.estado : null,
      presupuesto: presupuesto.ok ? presupuesto.estado : null,
    })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    if (error instanceof EmbeddingTextoNoConfigurado) return responder({ ok: false, mensaje: error.message }, 503)
    if (error instanceof Error && error.name === 'AbortError') return responder({ ok: false, mensaje: 'Indexación interrumpida por tiempo.' }, 504)
    console.error('Indexación texto FAST LOOK:', { nombre: error instanceof Error ? error.name : 'desconocido', mensaje: error instanceof Error ? error.message : 'sin mensaje' })
    return responder({ ok: false, mensaje: 'No fue posible indexar.' }, 500)
  } finally {
    clearTimeout(temporizador)
  }
}

export async function GET(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'Solo administradores.' }, 403)
    const cliente = clienteSupabaseUsuario(request)
    const estado = await leerEstadoIndiceTexto(cliente)
    const presupuesto = await leerEstadoPresupuesto(cliente)
    return responder({
      ok: true,
      proveedor: proveedorTextoConfigurado(),
      estado: estado.ok ? estado.estado : null,
      instalado: estado.ok,
      motivo: !estado.ok ? estado.mensaje : null,
      presupuesto: presupuesto.ok ? presupuesto.estado : null,
      presupuesto_instalado: presupuesto.ok,
      presupuesto_motivo: !presupuesto.ok ? presupuesto.mensaje : null,
    })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible leer el estado.' }, 500)
  }
}
