import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { ErrorAutenticacion, exigirAdministrador, exigirKikeadminNomina, obtenerPerfilAutenticado } from '@/lib/auth/servidor'
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase'
import { obtenerSupabaseAdmin } from '@/lib/supabaseAdmin'
import { ejecutarImportacion, PATRON_CODIGO_UBICACION } from '@/utils/importadorSh3d'
import { BUCKET_FOTOS_UBICACIONES } from '@/utils/ubicaciones'
import type { PanelUbicaciones, SolicitudBusqueda, TareasUbicaciones } from '@/types/ubicaciones'

export const dynamic = 'force-dynamic'

const sinCache = { 'Cache-Control': 'no-store' }
const tokenDe = (request: Request) => request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() || ''
const clienteDe = (request: Request) => createClient(supabaseUrl, supabaseAnonKey, { global: { headers: { Authorization: `Bearer ${tokenDe(request)}` } }, auth: { persistSession: false, autoRefreshToken: false } })
// Las funciones aún no existen en la base (migración sin instalar): el mapa 3D y la búsqueda sin ubicaciones siguen funcionando.
class SinInstalar extends Error {}
const responderError = (error: unknown) => {
  if (error instanceof SinInstalar) return Response.json({ ok: false, codigo: 'NO_INSTALADO', mensaje: 'Las ubicaciones todavía no están instaladas en el servidor.' }, { status: 503, headers: sinCache })
  const status = error instanceof ErrorAutenticacion ? error.status : 500
  const mensaje = error instanceof Error ? error.message.replace(/^[A-Z_]+:\s*/, '') : 'No fue posible procesar la ubicación.'
  return Response.json({ ok: false, mensaje }, { status, headers: sinCache })
}
const ejecutarRpc = async (request: Request, nombre: string, parametros: Record<string, unknown> = {}) => {
  const { data, error } = await clienteDe(request).rpc(nombre, parametros)
  if (error) {
    if (error.code === 'PGRST202' || /Could not find the function|function .* does not exist/i.test(error.message)) throw new SinInstalar(error.message)
    throw new Error(error.message)
  }
  return data
}

/** Firma en lote rutas privadas de Storage; si falla (sin llave de servicio, Storage caído) devuelve null y la pantalla sigue sin fotos. */
async function firmar(rutas: (string | null | undefined)[]): Promise<Map<string, string> | null> {
  const unicas = [...new Set(rutas.filter((r): r is string => !!r))]
  if (!unicas.length) return new Map()
  try {
    const { data, error } = await obtenerSupabaseAdmin().storage.from(BUCKET_FOTOS_UBICACIONES).createSignedUrls(unicas, 3600)
    if (error) throw error
    return new Map((data || []).flatMap((f) => f.path && f.signedUrl ? [[f.path, f.signedUrl] as [string, string]] : []))
  } catch { return null }
}

export async function GET(request: Request) {
  try {
    const perfil = await obtenerPerfilAutenticado(request)
    const vista = new URL(request.url).searchParams.get('vista')
    if (vista === 'historial') {
      await exigirKikeadminNomina(request)
      return Response.json({ ok: true, historial: await ejecutarRpc(request, 'obtener_historial_ubicaciones') }, { headers: sinCache })
    }
    if (vista === 'contador') {
      // Para la campana: si la Fase B no está instalada, simplemente no hay tareas.
      try { return Response.json({ ok: true, total: Number(await ejecutarRpc(request, 'contar_tareas_ubicaciones')) || 0 }, { headers: sinCache }) }
      catch (error) { if (error instanceof SinInstalar) return Response.json({ ok: true, total: 0, instalado: false }, { headers: sinCache }); throw error }
    }
    if (vista === 'tareas') {
      const tareas = await ejecutarRpc(request, 'obtener_tareas_ubicaciones') as TareasUbicaciones
      const todas: SolicitudBusqueda[] = [...tareas.mias, ...tareas.todas]
      const firmadas = await firmar(todas.flatMap((s) => [s.evidencia_ruta, s.evidencia_miniatura_ruta]))
      for (const s of todas) { s.evidencia_url = firmadas?.get(s.evidencia_ruta || ''); s.evidencia_miniatura_url = firmadas?.get(s.evidencia_miniatura_ruta || '') }
      return Response.json({ ok: true, tareas }, { headers: sinCache })
    }
    const panel = await ejecutarRpc(request, 'obtener_panel_ubicaciones') as PanelUbicaciones
    const firmadas = await firmar(panel.ubicaciones.flatMap((u) => [u.foto_ruta, u.miniatura_ruta]))
    panel.fotos_disponibles = firmadas !== null
    // Sólo decide si se muestra «Asignar lugar»; asignar_lugar_producto vuelve a exigir Admin en la base.
    panel.puede_asignar = perfil.rol === 'Admin'
    for (const u of panel.ubicaciones) {
      if (u.foto_ruta) u.foto_url = firmadas?.get(u.foto_ruta)
      if (u.miniatura_ruta) u.miniatura_url = firmadas?.get(u.miniatura_ruta)
    }
    return Response.json({ ok: true, panel }, { headers: sinCache })
  } catch (error) { return responderError(error) }
}

const uuid = z.string().uuid()
const rol = z.enum(['PRINCIPAL', 'SECUNDARIA', 'ALMACEN'])
const textoOpcional = (max: number) => z.string().max(max).nullable().optional()
const referencia3d = z.object({
  version: z.literal(1), objeto_id: z.string().min(1).max(100).optional(), objeto_nombre: z.string().max(120).optional(),
  punto: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).optional(),
}).strict().nullable()
// Importación desde Sweet Home 3D: lo que KIKEADMIN confirmó en la vista previa, ya convertido en operaciones.
const codigoUbicacion = z.string().regex(PATRON_CODIGO_UBICACION)
const tipoUbicacion = z.enum(['ESTABLECIMIENTO', 'ZONA', 'MUEBLE', 'NIVEL', 'COMPARTIMENTO'])
const destino = z.union([z.object({ id: uuid }).strict(), z.object({ ref: codigoUbicacion }).strict()])
const objeto3d = z.object({ objeto_id: z.string().min(1).max(100), objeto_nombre: z.string().max(120) }).strict()
const datosImportados = { codigo: codigoUbicacion, nombre: z.string().trim().min(1).max(120), tipo: tipoUbicacion, padre: destino.nullable() }
const operacionImportacion = z.discriminatedUnion('op', [
  z.object({ op: z.literal('crear'), ref: codigoUbicacion, datos: z.object(datosImportados).strict(), objeto: objeto3d }).strict(),
  z.object({ op: z.literal('editar'), id: uuid, version: z.number().int().min(1), datos: z.object({ ...datosImportados,
    instrucciones: z.string().max(2000).nullable(), observaciones: z.string().max(2000).nullable(), orden: z.number().int().min(0).max(100000) }).strict() }).strict(),
  z.object({ op: z.literal('vincular'), id: uuid, objeto: objeto3d }).strict(),
  z.object({ op: z.literal('asignar'), productoId: uuid, ubicacion: destino, rol }).strict(),
])
const entrada = z.discriminatedUnion('accion', [
  // Cualquier trabajador activo
  z.object({ accion: z.literal('confirmar'), productoId: uuid, ubicacionId: uuid }),
  z.object({ accion: z.literal('acomodar'), productoId: uuid, ubicacionId: uuid, cantidad: z.number().int().min(1).max(100000).nullable().optional() }),
  z.object({ accion: z.literal('reportar'), productoId: uuid.nullable(), ubicacionId: uuid.nullable(),
    tipo: z.enum(['UBICACION_INCORRECTA', 'NO_LOCALIZADO', 'OTRO', 'ESPACIO_LLENO', 'PRODUCTO_NUEVO', 'NECESITO_AYUDA']), comentario: textoOpcional(1000) }),
  z.object({ accion: z.literal('aceptar'), id: uuid }),
  // Admin (incluye KIKEADMIN): sólo la primera ubicación de un producto, en un compartimento activo
  z.object({ accion: z.literal('asignar-lugar'), productoId: uuid, ubicacionId: uuid }),
  z.object({ accion: z.literal('liberar'), id: uuid }),
  z.object({ accion: z.literal('responder'), id: uuid, respuesta: z.enum(['ENCONTRADO', 'PARCIAL', 'SIN_EXISTENCIA', 'NO_LOCALIZADO', 'UBICACION_INCORRECTA', 'NECESITO_AYUDA']),
    comentario: textoOpcional(1000), cantidad: z.number().int().min(0).max(100000).nullable().optional(), ubicacionId: uuid.nullable().optional() }),
  // Sólo KIKEADMIN
  z.object({ accion: z.literal('guardar'), id: uuid.nullable(), version: z.number().int().nullable(), datos: z.object({
    codigo: z.string().trim().min(1).max(40), nombre: z.string().trim().min(1).max(120),
    tipo: z.enum(['ESTABLECIMIENTO', 'ZONA', 'MUEBLE', 'NIVEL', 'COMPARTIMENTO']), padre_id: uuid.nullable(),
    instrucciones: textoOpcional(2000), observaciones: textoOpcional(2000), orden: z.number().int().min(0).max(100000),
  }) }),
  z.object({ accion: z.literal('estado'), id: uuid, activa: z.boolean() }),
  z.object({ accion: z.literal('asignar'), productoId: uuid, ubicacionId: uuid, rol, notas: textoOpcional(500) }),
  z.object({ accion: z.literal('quitar'), productoId: uuid, ubicacionId: uuid }),
  z.object({ accion: z.literal('mover'), productoId: uuid, desde: uuid, hacia: uuid }),
  z.object({ accion: z.literal('alias'), productoId: uuid, palabras: z.string().max(500) }),
  z.object({ accion: z.literal('resolver'), id: uuid, nota: textoOpcional(1000) }),
  z.object({ accion: z.literal('vincular-3d'), id: uuid, referencia: referencia3d }),
  z.object({ accion: z.literal('crear-solicitud'), datos: z.object({
    producto_id: uuid.nullable(), descripcion: textoOpcional(500), cantidad: z.number().int().min(1).max(100000).nullable(), variante: textoOpcional(120),
    prioridad: z.enum(['NORMAL', 'ALTA', 'URGENTE']), observaciones: textoOpcional(1000), requiere_evidencia: z.boolean(), para_todos: z.boolean(), destinatarios: z.array(uuid).max(100),
  }) }),
  z.object({ accion: z.literal('finalizar'), id: uuid, cancelar: z.boolean(), nota: textoOpcional(1000) }),
  z.object({ accion: z.literal('importar'), operaciones: z.array(operacionImportacion).min(1).max(1000) }),
])

export async function POST(request: Request) {
  try {
    await obtenerPerfilAutenticado(request)
    const validada = entrada.safeParse(await request.json().catch(() => null))
    if (!validada.success) return Response.json({ ok: false, mensaje: 'Los datos enviados no son válidos.' }, { status: 400, headers: sinCache })
    const d = validada.data
    const responder = (resultado: unknown) => Response.json({ ok: true, resultado }, { headers: sinCache })
    if (d.accion === 'confirmar') return responder(await ejecutarRpc(request, 'confirmar_producto_ubicacion', { p_producto_id: d.productoId, p_ubicacion_id: d.ubicacionId }))
    if (d.accion === 'acomodar') return responder(await ejecutarRpc(request, 'registrar_acomodo', { p_producto_id: d.productoId, p_ubicacion_id: d.ubicacionId, p_cantidad: d.cantidad ?? null }))
    if (d.accion === 'reportar') return responder(await ejecutarRpc(request, 'reportar_ubicacion', { p_producto_id: d.productoId, p_ubicacion_id: d.ubicacionId, p_tipo: d.tipo, p_comentario: d.comentario ?? null }))
    if (d.accion === 'aceptar') return responder(await ejecutarRpc(request, 'aceptar_solicitud_busqueda', { p_id: d.id }))
    if (d.accion === 'liberar') return responder(await ejecutarRpc(request, 'liberar_solicitud_busqueda', { p_id: d.id }))
    if (d.accion === 'responder') return responder(await ejecutarRpc(request, 'responder_solicitud_busqueda', { p_id: d.id, p_respuesta: d.respuesta, p_comentario: d.comentario ?? null, p_cantidad: d.cantidad ?? null, p_ubicacion_id: d.ubicacionId ?? null }))
    if (d.accion === 'asignar-lugar') {
      await exigirAdministrador(request)
      try { return responder(await ejecutarRpc(request, 'asignar_lugar_producto', { p_producto_id: d.productoId, p_ubicacion_id: d.ubicacionId })) }
      catch (error) { if (error instanceof SinInstalar) return Response.json({ ok: false, codigo: 'NO_INSTALADO', mensaje: 'Falta instalar en el servidor «Asignar lugar» (fastlook_ubicaciones_asignar_admin.sql). No se guardó nada.' }, { status: 503, headers: sinCache }); throw error }
    }
    // La base de datos vuelve a exigir KIKEADMIN en cada RPC; esto sólo corta antes.
    await exigirKikeadminNomina(request)
    switch (d.accion) {
      // Cada operación usa las mismas funciones de la base (que exigen KIKEADMIN y no duplican); se detiene en el primer error.
      case 'importar': {
        // Sin la Fase B (vincular con el mapa) se detiene ANTES de crear nada. La sonda no escribe: pide un id que no existe.
        try { await ejecutarRpc(request, 'vincular_ubicacion_3d', { p_id: '00000000-0000-0000-0000-000000000000', p_referencia: null }) }
        catch (error) { if (error instanceof SinInstalar) return Response.json({ ok: false, codigo: 'NO_INSTALADO', mensaje: 'Falta instalar en el servidor la Fase B de ubicaciones (vínculo con el mapa). No se aplicó nada.' }, { status: 503, headers: sinCache }) }
        return responder(await ejecutarImportacion(d.operaciones, (nombre, parametros) => ejecutarRpc(request, nombre, parametros)))
      }
      case 'guardar': return responder(await ejecutarRpc(request, 'guardar_ubicacion', { p_id: d.id, p_version: d.version, p_datos: d.datos }))
      case 'estado': return responder(await ejecutarRpc(request, 'cambiar_estado_ubicacion', { p_id: d.id, p_activa: d.activa }))
      case 'asignar': return responder(await ejecutarRpc(request, 'asignar_producto_ubicacion', { p_producto_id: d.productoId, p_ubicacion_id: d.ubicacionId, p_rol: d.rol, p_notas: d.notas ?? null }))
      case 'quitar': return responder(await ejecutarRpc(request, 'quitar_producto_ubicacion', { p_producto_id: d.productoId, p_ubicacion_id: d.ubicacionId }))
      case 'mover': return responder(await ejecutarRpc(request, 'mover_producto_ubicacion', { p_producto_id: d.productoId, p_desde: d.desde, p_hacia: d.hacia }))
      case 'alias': return responder(await ejecutarRpc(request, 'guardar_alias_producto', { p_producto_id: d.productoId, p_palabras: d.palabras }))
      case 'resolver': return responder(await ejecutarRpc(request, 'resolver_reporte_ubicacion', { p_id: d.id, p_nota: d.nota ?? null }))
      case 'vincular-3d': return responder(await ejecutarRpc(request, 'vincular_ubicacion_3d', { p_id: d.id, p_referencia: d.referencia }))
      case 'crear-solicitud': return responder(await ejecutarRpc(request, 'crear_solicitud_busqueda', { p_datos: d.datos }))
      case 'finalizar': return responder(await ejecutarRpc(request, 'finalizar_solicitud_busqueda', { p_id: d.id, p_cancelar: d.cancelar, p_nota: d.nota ?? null }))
    }
  } catch (error) { return responderError(error) }
}
