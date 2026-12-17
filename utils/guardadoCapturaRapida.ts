import type { SupabaseClient } from '@supabase/supabase-js'
import type { Producto } from '@/types'
import type { BorradorRevisionCaptura, DatosRevisionCaptura } from '@/types/capturaRapida'
import { normalizarCodigoBarras } from '@/utils/codigoBarras'
import { buscarCatalogoVenta } from '@/utils/catalogoVenta'

type PasoOperacion = BorradorRevisionCaptura['operacion']['pasosCompletados'][number]
export interface ResultadoGuardadoCaptura { producto: Producto; borrador: BorradorRevisionCaptura; correccionesCatalogoPendientes: boolean }

const conPaso = (borrador: BorradorRevisionCaptura, paso: PasoOperacion, productoId?: string): BorradorRevisionCaptura => {
  if (productoId) borrador.operacion.productoCreadoId = productoId
  if (!borrador.operacion.pasosCompletados.includes(paso)) borrador.operacion.pasosCompletados.push(paso)
  return borrador
}

const tokenSesion = async (supabase: SupabaseClient) => {
  const { data } = await supabase.auth.getSession()
  if (!data.session?.access_token) throw new Error('Tu sesión terminó. Inicia sesión nuevamente.')
  return data.session.access_token
}

const obtenerProducto = async (supabase: SupabaseClient, id: string): Promise<Producto> => {
  const { data, error } = await supabase.from('productos').select('*').eq('id', id).maybeSingle()
  if (error || !data) throw new Error('El producto ya no existe o no fue posible leer su estado actual.')
  return data as Producto
}

const igual = (a: unknown, b: unknown) => (a ?? '') === (b ?? '') || Number(a) === Number(b)
const camposProducto: Array<[keyof DatosRevisionCaptura, keyof Producto]> = [
  ['nombre', 'nombre'], ['proveedor', 'proveedor'], ['precio', 'precio'], ['costo', 'costo'], ['stock', 'stock'],
  ['codigoBarras', 'codigo_barras'], ['tipo', 'tipo'], ['stockMinimo', 'stock_minimo'], ['ubicacion', 'ubicacion'],
  ['imagenUrl', 'imagen_url'], ['imagenThumbnailUrl', 'imagen_thumbnail_url'],
]

const comprobarConflictos = (borrador: BorradorRevisionCaptura, actual: Producto) => {
  for (const [campoBorrador, campoProducto] of camposProducto) {
    if (!igual(borrador.original[campoBorrador], borrador.propuesta[campoBorrador]) && !igual(borrador.original[campoBorrador], actual[campoProducto])) {
      throw new Error(`Conflicto: ${String(campoBorrador)} cambió desde que abriste la revisión. Vuelve a buscar el producto y revisa el valor actual antes de guardar.`)
    }
  }
}

async function llamarProductos(token: string, cuerpo: unknown): Promise<Producto> {
  const respuesta = await fetch('/api/productos', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(cuerpo) }).catch(() => null)
  const resultado = respuesta ? await respuesta.json().catch(() => null) as { ok?: boolean; mensaje?: string; producto?: Producto } | null : null
  if (!respuesta || !resultado) throw new Error('No se recibió respuesta del servidor. La operación conserva su identificador para poder recuperarla.')
  if (!respuesta.ok || !resultado.ok || !resultado.producto) throw new Error(resultado.mensaje || 'No fue posible guardar el producto.')
  return resultado.producto
}

const payloadEdicion = (actual: Producto, propuesta: DatosRevisionCaptura) => ({
  codigo: actual.codigo, nombre: propuesta.nombre.trim(), tipo: propuesta.tipo.trim() || actual.tipo || 'OTROS',
  precio: Number(propuesta.precio), costo: propuesta.costo == null ? null : Number(propuesta.costo), stock: null,
  stock_minimo: Number(propuesta.stockMinimo), ubicacion: propuesta.ubicacion || null, proveedor: propuesta.proveedor || null,
  imagen_url: propuesta.imagenUrl || null, imagen_thumbnail_url: propuesta.imagenThumbnailUrl || null,
  usar_imagen_principal: Boolean(actual.usar_imagen_principal),
})

async function asignarBarcode(supabase: SupabaseClient, producto: Producto, codigoSolicitado: string): Promise<Producto> {
  const normalizado = normalizarCodigoBarras(codigoSolicitado) || null
  const { data, error } = await supabase.rpc('asignar_codigo_barras_producto', { p_producto_id: producto.id, p_codigo_barras: normalizado })
  if (error) throw new Error('No fue posible guardar el código de barras. El producto permanece creado y puedes reanudar esta operación.')
  const respuesta = data as { ok?: boolean; codigo?: string; producto_existente_id?: string; codigo_nuevo?: string | null } | null
  if (respuesta?.codigo === 'CODIGO_BARRAS_DUPLICADO') throw new Error(`El código de barras pertenece a otro producto${respuesta.producto_existente_id ? ` (${respuesta.producto_existente_id})` : ''}.`)
  if (!respuesta?.ok || !['CODIGO_BARRAS_ACTUALIZADO', 'CODIGO_BARRAS_SIN_CAMBIOS'].includes(respuesta.codigo || '')) throw new Error('La asignación del código de barras no devolvió una confirmación válida.')
  return { ...producto, codigo_barras: respuesta.codigo_nuevo ?? normalizado }
}

async function cambiarStock(supabase: SupabaseClient, producto: Producto, stockNuevo: number, motivo: string): Promise<Producto> {
  const { data, error } = await supabase.rpc('cambiar_stock_producto', { p_producto_id: producto.id, p_stock_esperado: Number(producto.stock), p_stock_nuevo: stockNuevo, p_motivo: motivo })
  if (error) throw new Error('No fue posible ajustar las existencias. El producto pudo guardar otros cambios; revisa y reanuda.')
  const respuesta = data as { ok?: boolean; codigo?: string; stock_actual?: number; stock_nuevo?: number } | null
  if (respuesta?.codigo === 'STOCK_CAMBIO') throw new Error(`Conflicto de existencias: ahora hay ${respuesta.stock_actual}. Revisa el producto antes de volver a guardar.`)
  if (!respuesta?.ok || !['STOCK_ACTUALIZADO', 'STOCK_SIN_CAMBIOS'].includes(respuesta.codigo || '') || Number(respuesta.stock_nuevo) !== stockNuevo) throw new Error('El ajuste de existencias no devolvió una confirmación coherente.')
  return { ...producto, stock: stockNuevo }
}

export async function guardarProductoExistente({ supabase, borrador }: { supabase: SupabaseClient; borrador: BorradorRevisionCaptura }): Promise<ResultadoGuardadoCaptura> {
  if (!borrador.producto) throw new Error('No hay producto de inventario para actualizar.')
  const actual = await obtenerProducto(supabase, borrador.producto.id)
  comprobarConflictos(borrador, actual)
  const token = await tokenSesion(supabase)
  let producto = actual
  const cambioGeneral = (['nombre', 'proveedor', 'precio', 'costo', 'tipo', 'stockMinimo', 'ubicacion', 'imagenUrl', 'imagenThumbnailUrl'] as const).some((campo) => !igual(borrador.original[campo], borrador.propuesta[campo]))
  if (cambioGeneral) {
    producto = await llamarProductos(token, { operacion: 'EDITAR', productoId: actual.id, producto: payloadEdicion(actual, borrador.propuesta) })
    Object.assign(borrador.original, {
      nombre: borrador.propuesta.nombre, proveedor: borrador.propuesta.proveedor, precio: borrador.propuesta.precio,
      costo: borrador.propuesta.costo, tipo: borrador.propuesta.tipo, stockMinimo: borrador.propuesta.stockMinimo,
      ubicacion: borrador.propuesta.ubicacion, imagenUrl: borrador.propuesta.imagenUrl,
      imagenThumbnailUrl: borrador.propuesta.imagenThumbnailUrl,
    })
    conPaso(borrador, 'PRODUCTO')
  }
  if (!igual(borrador.original.codigoBarras, borrador.propuesta.codigoBarras)) {
    producto = await asignarBarcode(supabase, producto, borrador.propuesta.codigoBarras)
    borrador.original.codigoBarras = borrador.propuesta.codigoBarras
    conPaso(borrador, 'CODIGO_BARRAS')
  }
  if (!igual(borrador.original.stock, borrador.propuesta.stock)) {
    if (!Number.isInteger(borrador.propuesta.stock) || Number(borrador.propuesta.stock) < 0) throw new Error('Las existencias deben ser un entero igual o mayor a cero.')
    producto = await cambiarStock(supabase, producto, Number(borrador.propuesta.stock), borrador.observaciones.trim() || 'Revisión desde Captura rápida')
    borrador.original.stock = borrador.propuesta.stock
    conPaso(borrador, 'STOCK')
  }
  if (borrador.catalogo && !borrador.catalogo.inventario_producto_id && !borrador.operacion.pasosCompletados.includes('VINCULO_CATALOGO')) {
    await vincularCatalogo(supabase, token, borrador.catalogo.id, producto.id)
    conPaso(borrador, 'VINCULO_CATALOGO')
  }
  const correccionesCatalogoPendientes = borrador.original.referencia !== borrador.propuesta.referencia || JSON.stringify(borrador.original.compatibilidades) !== JSON.stringify(borrador.propuesta.compatibilidades)
  return { producto, borrador, correccionesCatalogoPendientes }
}

async function validarAltaNueva(supabase: SupabaseClient, borrador: BorradorRevisionCaptura): Promise<void> {
  if (borrador.catalogo?.inventario_producto_id) throw new Error(`Este catálogo ya está vinculado al producto ${borrador.catalogo.inventario_producto_id}. Actualiza el inventario; no se creó otra fila.`)
  if (borrador.catalogo) {
    const { data, error } = await supabase.from('catalogo_productos').select('inventario_producto_id').eq('id', borrador.catalogo.id).maybeSingle()
    if (error) throw new Error('No fue posible volver a comprobar el vínculo del catálogo. No se creó ningún producto.')
    if (data?.inventario_producto_id) throw new Error(`El catálogo fue vinculado mientras revisabas (${data.inventario_producto_id}). No se creó otra fila.`)
  }
  const barcode = normalizarCodigoBarras(borrador.propuesta.codigoBarras)
  if (barcode) {
    const { data, error } = await supabase.from('productos').select('id,nombre,codigo').eq('codigo_barras', barcode).limit(1)
    if (error) throw new Error('No fue posible comprobar duplicados por código de barras. No se creó ningún producto.')
    if (data?.[0]) throw new Error(`El código de barras ya pertenece a ${data[0].nombre} (${data[0].codigo}).`)
  }
  if (!borrador.catalogo && borrador.propuesta.referencia.trim() && borrador.propuesta.proveedor.trim()) {
    const coincidencias = await buscarCatalogoVenta(supabase, { codigos: [borrador.propuesta.referencia.trim()], limite: 20 })
    const mismaIdentidad = coincidencias.productos.find((item) => item.codigo_original.trim().toUpperCase() === borrador.propuesta.referencia.trim().toUpperCase() && item.proveedor_nombre.trim().toUpperCase() === borrador.propuesta.proveedor.trim().toUpperCase())
    if (mismaIdentidad) throw new Error(`La referencia ya existe para ${mismaIdentidad.proveedor_nombre}. Vuelve a buscarla y crea o revisa desde el registro de catálogo para conservar su identidad.`)
  }
}

async function vincularCatalogo(supabase: SupabaseClient, token: string, catalogoId: string, productoId: string) {
  const respuesta = await fetch('/api/catalogo-proveedores', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ operacion: 'VINCULAR', catalogoProductoId: catalogoId, productoId }) }).catch(() => null)
  const resultado = respuesta ? await respuesta.json().catch(() => null) as { ok?: boolean; mensaje?: string } | null : null
  if (!respuesta?.ok || !resultado?.ok) throw new Error(resultado?.mensaje || 'El producto fue creado, pero no se pudo vincular con el catálogo. Reanuda esta operación; no vuelvas a crearlo.')
}

async function recibirStockInicial(supabase: SupabaseClient, borrador: BorradorRevisionCaptura, producto: Producto, cantidad: number) {
  const { data, error } = await supabase.rpc('recibir_mercancia_producto', { p_idempotency_key: borrador.operacion.idempotenciaStockId, p_producto_id: producto.id, p_cantidad: cantidad, p_motivo: borrador.observaciones.trim() || 'Existencia inicial desde Captura rápida' })
  if (error) throw new Error('El producto fue creado, pero no se pudieron registrar las existencias iniciales. Reanuda esta operación; la recepción conserva su identificador.')
  const respuesta = data as { stock_nuevo?: number } | null
  if (Number(respuesta?.stock_nuevo) !== cantidad) throw new Error('La recepción inicial no devolvió el saldo esperado. Revisa inventario antes de reintentar.')
  return { ...producto, stock: cantidad }
}

export async function guardarProductoNuevo({ supabase, borrador: inicial, generarCodigo }: { supabase: SupabaseClient; borrador: BorradorRevisionCaptura; generarCodigo: () => Promise<string> }): Promise<ResultadoGuardadoCaptura> {
  const borrador = inicial
  const token = await tokenSesion(supabase)
  let producto: Producto
  if (borrador.operacion.productoCreadoId) producto = await obtenerProducto(supabase, borrador.operacion.productoCreadoId)
  else {
    await validarAltaNueva(supabase, borrador)
    if (!borrador.propuesta.nombre.trim() || borrador.propuesta.precio == null || Number(borrador.propuesta.precio) < 0) throw new Error('Nombre y precio de venta válido son obligatorios.')
    const codigo = await generarCodigo()
    producto = await llamarProductos(token, { operacion: 'CREAR', solicitudId: borrador.operacion.solicitudCreacionId, producto: {
      codigo, nombre: borrador.propuesta.nombre.trim(), tipo: borrador.propuesta.tipo.trim() || 'OTROS', precio: Number(borrador.propuesta.precio),
      costo: Number(borrador.propuesta.costo || 0), stock: 0, stock_minimo: Number(borrador.propuesta.stockMinimo || 5),
      ubicacion: borrador.propuesta.ubicacion || null, proveedor: borrador.propuesta.proveedor || null,
      imagen_url: borrador.propuesta.imagenUrl || null, imagen_thumbnail_url: borrador.propuesta.imagenThumbnailUrl || null, usar_imagen_principal: false,
    } })
    conPaso(borrador, 'PRODUCTO', producto.id)
  }
  if (!borrador.operacion.pasosCompletados.includes('CODIGO_BARRAS') && borrador.propuesta.codigoBarras.trim()) {
    producto = await asignarBarcode(supabase, producto, borrador.propuesta.codigoBarras)
    conPaso(borrador, 'CODIGO_BARRAS')
  }
  if (borrador.catalogo && !borrador.operacion.pasosCompletados.includes('VINCULO_CATALOGO')) {
    await vincularCatalogo(supabase, token, borrador.catalogo.id, producto.id)
    conPaso(borrador, 'VINCULO_CATALOGO')
  }
  const stock = Number(borrador.propuesta.stock || 0)
  if (!Number.isInteger(stock) || stock < 0) throw new Error('Las existencias iniciales deben ser un entero igual o mayor a cero.')
  if (stock > 0 && !borrador.operacion.pasosCompletados.includes('STOCK')) {
    producto = await recibirStockInicial(supabase, borrador, producto, stock)
    conPaso(borrador, 'STOCK')
  }
  const catalogoCambiado = borrador.original.referencia !== borrador.propuesta.referencia || JSON.stringify(borrador.original.compatibilidades) !== JSON.stringify(borrador.propuesta.compatibilidades)
  return { producto, borrador, correccionesCatalogoPendientes: catalogoCambiado }
}
