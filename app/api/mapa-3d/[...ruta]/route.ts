import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { ErrorAutenticacion, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { CARPETA_MAPA_3D, rutaArchivoMapaValida } from '@/utils/mapa3d'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TIPOS: Record<string, string> = { json: 'application/json; charset=utf-8', obj: 'text/plain; charset=utf-8', mtl: 'text/plain; charset=utf-8' }

/**
 * Modelo 3D del establecimiento: sólo con sesión de un trabajador activo (Admin o Vendedor). Los archivos están fuera de public/
 * (next.config.ts los incluye en esta función con outputFileTracingIncludes). La caché es privada del navegador de quien inició sesión.
 */
export async function GET(request: Request, { params }: { params: Promise<{ ruta: string[] }> }) {
  try {
    await obtenerPerfilAutenticado(request)
    const ruta = (await params).ruta.join('/')
    if (!rutaArchivoMapaValida(ruta)) return Response.json({ ok: false, mensaje: 'Archivo no válido.' }, { status: 404 })
    // turbopackIgnore: sin él, la ruta dinámica hace que Vercel empaquete todo el proyecto en esta función; el modelo ya lo incluye next.config.ts.
    const contenido = await readFile(path.join(/* turbopackIgnore: true */ process.cwd(), CARPETA_MAPA_3D, ruta)).catch(() => null)
    if (!contenido) return Response.json({ ok: false, mensaje: 'Archivo no encontrado.' }, { status: 404 })
    // Vercel limita la respuesta de una función a ~4.5 MB (Cascos.obj pesa 4.2 MB). Si el visor lo pide (X-Mapa-Gzip), va comprimido como
    // contenido —no como Content-Encoding, que el servidor podría volver a comprimir— y el visor lo descomprime con DecompressionStream.
    const gzip = request.headers.get('x-mapa-gzip') === '1'
    return new Response(new Uint8Array(gzip ? gzipSync(contenido) : contenido), { headers: {
      'Content-Type': gzip ? 'application/gzip' : TIPOS[ruta.split('.').pop() || ''] || 'application/octet-stream',
      'Vary': 'X-Mapa-Gzip, Authorization',
      'Cache-Control': ruta === 'distribucion.json' ? 'private, no-cache' : 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    } })
  } catch (error) {
    const status = error instanceof ErrorAutenticacion ? error.status : 500
    return Response.json({ ok: false, mensaje: error instanceof Error ? error.message : 'No fue posible entregar el modelo.' }, { status })
  }
}
