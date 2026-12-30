import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ResultadoBusquedaProducto, ProductoAsistente } from '@/types/asistente'
import type { RolUsuario } from '@/types'
import { buscarCodigoBarrasExacto, normalizarCodigoBarras } from '@/utils/busqueda'
import { normalizarEspanol } from '@/lib/vision/refinarCoincidenciasProducto'
import { EmbeddingTextoNoConfigurado, generarEmbeddingTexto, proveedorTextoConfigurado } from '@/lib/vision/embeddingTexto'
import { buscarPorEmbeddingTexto } from '@/lib/vision/indiceTexto'

// FAST LOOK AI V5.1.4 · buscador propio del asistente administrativo.
//
// Antes delegábamos en `buscarProductos` (compartido con el POS), que recorta duro los candidatos:
//   coincidencias: puntaje >= 0.62
//   productosParecidos: sólo si coincidencias está vacío, puntaje >= 0.28
// Para "filtros de aceite" vs "Filtro de aceite cualquiera" el nombre da ~0.59 → cae en parecidos.
// Si *otro* producto cruza 0.62 por match en proveedor/ubicación, parecidos queda vacío y FL-0799
// nunca llega al refinador — el admin ve 0 resultados aunque el producto exista.
//
// Este buscador:
//   · Lee todo el catálogo activo (archivado != true).
//   · No puntúa por ubicación/proveedor (esos campos no acreditan identidad en asignación de tareas).
//   · Devuelve TODOS los candidatos que mencionan el término en nombre/código/categoría (crudos), para
//     que refinarCoincidencias aplique sus reglas de identidad y clasifique confiable vs posible.
//   · Soporta código exacto (barcode + código interno) con corto-circuito.
// NO toca `buscarProductos` — POS/Venta/Inventario/Lista siguen igual.

interface ProductoCrudo {
  id: string
  nombre: string | null
  codigo: string | null
  codigo_barras: string | null
  precio: number | null
  costo: number | null
  stock: number | null
  ubicacion: string | null
  proveedor: string | null
  tipo: string | null
  archivado?: boolean | null
}

const presentar = (p: ProductoCrudo, rol: RolUsuario): ProductoAsistente => ({
  id: p.id,
  nombre: p.nombre || '',
  codigo: p.codigo || '',
  existencia: Number(p.stock || 0),
  precio: Number(p.precio || 0),
  ...(rol === 'Admin' ? { costo: Number(p.costo || 0) } : {}),
  ubicacion: p.ubicacion || '',
  proveedor: p.proveedor || '',
  categoria: p.tipo || '',
})

const compactar = (valor: string): string => normalizarEspanol(valor).replace(/\s/g, '')

export async function buscarProductosAsistente(
  termino: string,
  rol: RolUsuario,
  cliente: SupabaseClient,
): Promise<ResultadoBusquedaProducto[]> {
  const terminoLimpio = (termino || '').trim()
  if (!terminoLimpio) return []

  const { data: productos, error } = await cliente
    .from('productos')
    .select('id,nombre,codigo,codigo_barras,precio,costo,stock,ubicacion,proveedor,tipo,archivado')
    .or('archivado.is.null,archivado.eq.false')

  if (error) throw new Error(`No fue posible consultar productos: ${error.message}`)
  const crudos = (productos as ProductoCrudo[] | null) || []

  // 1. Código de barras exacto: corto-circuito con puntaje 1. El refinador lo etiquetará como `exacto`
  //    y permitirá preselección segura.
  const barcodeHit = buscarCodigoBarrasExacto(crudos, terminoLimpio)
  if (barcodeHit) {
    return [{
      producto: presentar(barcodeHit, rol),
      puntaje: 1,
      motivoCoincidencia: 'Coincidencia exacta por código de barras',
    }]
  }

  // 2. Código interno exacto: comparación compactada (ignora guiones y espacios). También preseleccionable.
  const terminoCompacto = compactar(terminoLimpio)
  if (terminoCompacto.length >= 3) {
    const codigoHit = crudos.find((p) => compactar(p.codigo || '') === terminoCompacto)
    if (codigoHit) {
      return [{
        producto: presentar(codigoHit, rol),
        puntaje: 1,
        motivoCoincidencia: 'Coincidencia exacta por código',
      }]
    }
  }

  // 3. Candidatos textuales: devolvemos todos los productos cuyo nombre normalizado comparte al menos
  //    una palabra con el término normalizado. Sin cutoff duro — el refinador decide identidad.
  //    Las palabras comunes (stopwords/genéricas) las descarta el propio refinador vía tokensDistintivos.
  const terminoNorm = normalizarEspanol(terminoLimpio)
  const palabrasTermino = terminoNorm.split(' ').filter(Boolean)
  if (palabrasTermino.length === 0) return []

  const resultados: ResultadoBusquedaProducto[] = []
  for (const p of crudos) {
    const nombreNorm = normalizarEspanol(p.nombre || '')
    const categoriaNorm = normalizarEspanol(p.tipo || '')
    // Rápido: si ninguna palabra aparece ni en nombre ni en categoría, no lo mandamos al refinador
    // (igual lo descartaría, ahorra trabajo).
    const alguna = palabrasTermino.some((w) =>
      nombreNorm.includes(w) || nombreNorm.includes(w + 's') || nombreNorm.includes(w + 'es') ||
      categoriaNorm.includes(w) || categoriaNorm.includes(w + 's') || categoriaNorm.includes(w + 'es'),
    )
    if (!alguna) continue
    resultados.push({
      producto: presentar(p, rol),
      puntaje: 0.5, // placeholder; el refinador recalcula por identidad
      motivoCoincidencia: 'Candidato por nombre o categoría',
    })
  }

  // V5.2 · fallback semántico: si la textual determinista no halló nada y el proveedor está configurado,
  // pedimos vecinos al índice semántico. El refinador después aplica identidad y descarta ruido.
  // Costo: 1 embedding por consulta (~$0.00002 OpenAI). No se dispara si ya hay candidatos textuales.
  if (resultados.length === 0 && proveedorTextoConfigurado() !== 'none') {
    try {
      const emb = await generarEmbeddingTexto(terminoNorm)
      const sem = await buscarPorEmbeddingTexto(cliente, emb.vector, 15, rol)
      if (sem.ok) return sem.candidatos
    } catch (error) {
      // Si el proveedor no está configurado o el índice no está instalado, seguimos sin semántica.
      // No propagamos el error para no romper la búsqueda determinista del admin.
      if (!(error instanceof EmbeddingTextoNoConfigurado)) {
        console.warn('Fallback semántico V5.2 falló:', error instanceof Error ? error.message : 'sin mensaje')
      }
    }
  }

  return resultados
}

export const normalizarCodigoBusqueda = normalizarCodigoBarras
