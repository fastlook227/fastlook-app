import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'
import { EmbeddingNoConfigurado, generarEmbeddingImagen, hashImagen, proveedorConfigurado } from '@/lib/vision/embeddingImagen'
import { leerEstadoIndice } from '@/lib/vision/indiceVisual'

// FAST LOOK Vision V4 · indexación incremental del índice visual.
// Solo Admin. Procesa un lote pequeño por llamada para evitar timeouts de Vercel. Idempotente:
//   - Si el hash de la imagen no cambió respecto a lo indexado, salta sin consumir embedding.
//   - Upsert atómico vía RPC (service_role) — productos existentes se actualizan en sitio.
//   - Productos archivados o sin imagen quedan fuera.
// No ejecuta nada si el proveedor de embeddings no está configurado: devuelve 503 con mensaje claro.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TIEMPO_MAXIMO_MS = 60_000
const LOTE_DEFAULT = 10
const LOTE_MAXIMO = 25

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
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'Solo administradores pueden ejecutar la indexación.' }, 403)

    const proveedor = proveedorConfigurado()
    if (proveedor === 'none') return responder({
      ok: false,
      mensaje: 'Proveedor de embeddings visuales no configurado. Define VISION_EMBEDDING_PROVIDER (cohere|vertex) y sus credenciales antes de indexar.',
      proveedor,
    }, 503)

    const cuerpoRaw = await request.json().catch(() => ({}))
    const cuerpo = CuerpoSchema.safeParse(cuerpoRaw)
    if (!cuerpo.success) return responder({ ok: false, mensaje: 'Parámetros no válidos.' }, 400)
    const lote = cuerpo.data.lote ?? LOTE_DEFAULT
    const forzar = cuerpo.data.forzar ?? false

    const clienteAdmin = obtenerSupabaseAdmin()
    const clienteUsuario = clienteSupabaseUsuario(request)

    // Candidatos a indexar: productos activos con imagen; si no se fuerza, solo los que no estén ya en el índice
    // o cuyo imagen_url haya cambiado desde la última indexación.
    // RLS respeta el token Admin del usuario; la escritura del índice va por service_role bajo RPC.
    const { data: productos, error: errorProductos } = await clienteUsuario
      .from('productos')
      .select('id, nombre, codigo, imagen_url, imagen_thumbnail_url, archivado')
      .not('archivado', 'eq', true)
      .not('imagen_url', 'is', null)
      .limit(lote * 5) // trae un poco más para permitir filtrar por "ya indexado con mismo hash"

    if (errorProductos) return responder({ ok: false, mensaje: `No se pudo leer productos: ${errorProductos.message}` }, 500)
    const filas = (productos as Array<{ id: string; nombre: string | null; codigo: string | null; imagen_url: string | null; imagen_thumbnail_url: string | null }> | null) || []

    // Si no se fuerza, consulta hashes actuales del índice y salta los que coincidan.
    const ids = filas.map((f) => f.id)
    const { data: existentes } = await clienteUsuario
      .from('vision_indice_productos').select('producto_id, imagen_hash').in('producto_id', ids)
    const indexados = new Map<string, string>()
    for (const e of (existentes as Array<{ producto_id: string; imagen_hash: string }> | null) || []) indexados.set(e.producto_id, e.imagen_hash)

    let procesados = 0, actualizados = 0, saltados = 0, fallidos = 0
    const errores: Array<{ producto_id: string; motivo: string }> = []

    for (const fila of filas) {
      if (procesados >= lote) break
      const url = fila.imagen_thumbnail_url || fila.imagen_url
      if (!url) { saltados++; continue }
      try {
        const bytes = await fetch(url, { signal: abort.signal })
        if (!bytes.ok) { fallidos++; errores.push({ producto_id: fila.id, motivo: `Descarga falló: ${bytes.status}` }); continue }
        const mime = bytes.headers.get('content-type') || 'image/jpeg'
        const buffer = Buffer.from(await bytes.arrayBuffer())
        const hashNuevo = hashImagen(buffer)
        if (!forzar && indexados.get(fila.id) === hashNuevo) { saltados++; continue }

        const emb = await generarEmbeddingImagen(buffer, mime.split(';')[0])
        const { error: errorUpsert } = await clienteAdmin.rpc('upsert_vision_indice', {
          p_producto_id: fila.id, p_imagen_hash: hashNuevo, p_embedding: emb.vector,
          p_modelo: emb.modelo, p_version: emb.version, p_dim: emb.dim,
        })
        if (errorUpsert) { fallidos++; errores.push({ producto_id: fila.id, motivo: `Upsert: ${errorUpsert.message}` }); continue }
        procesados++; actualizados++
      } catch (e) {
        fallidos++
        errores.push({ producto_id: fila.id, motivo: e instanceof Error ? e.name : 'error_desconocido' })
      }
    }

    const estado = await leerEstadoIndice(clienteUsuario)
    return responder({
      ok: true, proveedor,
      lote_pedido: lote, procesados, actualizados, saltados_sin_cambio: saltados, fallidos,
      errores: errores.slice(0, 20),
      estado: estado.ok ? estado.estado : null,
    })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    if (error instanceof EmbeddingNoConfigurado) return responder({ ok: false, mensaje: error.message }, 503)
    if (error instanceof Error && error.name === 'AbortError') return responder({ ok: false, mensaje: 'Indexación interrumpida por tiempo.' }, 504)
    console.error('Indexación visión FAST LOOK:', { nombre: error instanceof Error ? error.name : 'desconocido', mensaje: error instanceof Error ? error.message : 'sin mensaje' })
    return responder({ ok: false, mensaje: 'No fue posible indexar.' }, 500)
  } finally {
    clearTimeout(temporizador)
  }
}

export async function GET(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    if (perfil.rol !== 'Admin') return responder({ ok: false, mensaje: 'Solo administradores.' }, 403)
    const estado = await leerEstadoIndice(clienteSupabaseUsuario(request))
    return responder({ ok: true, proveedor: proveedorConfigurado(), estado: estado.ok ? estado.estado : null, instalado: estado.ok, motivo: !estado.ok ? estado.mensaje : null })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible leer el estado.' }, 500)
  }
}
