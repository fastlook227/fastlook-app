import { NextResponse } from 'next/server'
import { ErrorAutenticacion, clienteSupabaseUsuario, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { buscarProductos } from '@/lib/asistente/buscadorProductos'

// Autocompletar de productos para el selector del chat admin (V5.1.2). Reutiliza el buscador del asistente
// — así resuelve plural/singular, acentos, variaciones y códigos. Lectura; sin presupuesto IA.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const responder = (cuerpo: Record<string, unknown>, status = 200) => NextResponse.json(cuerpo, { status })

export async function GET(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    const q = (new URL(request.url).searchParams.get('q') || '').trim()
    if (!q || q.length < 2) return responder({ ok: true, candidatos: [] })
    if (q.length > 80) return responder({ ok: false, mensaje: 'Consulta demasiado larga.' }, 400)

    const cliente = clienteSupabaseUsuario(request)
    const { coincidencias, productosParecidos } = await buscarProductos(q, perfil.rol, cliente)
    const combinadas = [...coincidencias, ...productosParecidos].filter((c) => c.puntaje >= 0.45).slice(0, 10)
    if (combinadas.length === 0) return responder({ ok: true, candidatos: [] })

    const ids = combinadas.map((c) => c.producto.id)
    const { data: fotos } = await cliente.from('productos').select('id, imagen_url, imagen_thumbnail_url').in('id', ids)
    const mapa = new Map(((fotos as Array<{ id: string; imagen_url: string | null; imagen_thumbnail_url: string | null }> | null) || []).map((f) => [f.id, f.imagen_thumbnail_url || f.imagen_url]))
    const candidatos = combinadas.map((c) => ({
      id: c.producto.id, nombre: c.producto.nombre, codigo: c.producto.codigo,
      precio: c.producto.precio, existencia: c.producto.existencia,
      ubicacion: c.producto.ubicacion, categoria: c.producto.categoria,
      imagen_url: mapa.get(c.producto.id) ?? null,
      motivo: c.motivoCoincidencia, puntaje: c.puntaje,
    }))
    return responder({ ok: true, candidatos })
  } catch (error) {
    if (error instanceof ErrorAutenticacion) return responder({ ok: false, mensaje: error.message }, error.status)
    return responder({ ok: false, mensaje: 'No fue posible buscar productos.' }, 500)
  }
}
