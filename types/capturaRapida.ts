import type { Producto } from '@/types'
import type { ArticuloCatalogoVenta } from '@/utils/catalogoVenta'

export type MotivoRevisionCaptura =
  | 'PRECIO'
  | 'COSTO'
  | 'NOMBRE'
  | 'COMPATIBILIDAD'
  | 'CODIGO'
  | 'EXISTENCIAS'
  | 'IMAGEN'
  | 'OTRO'

export type EstadoPendienteCaptura = 'PENDIENTE' | 'PARCIAL' | 'RESUELTO'
export type OrigenCaptura = 'INVENTARIO' | 'CATALOGO' | 'DESCONOCIDO'

export interface DatosRevisionCaptura {
  nombre: string
  referencia: string
  proveedor: string
  precio: number | null
  costo: number | null
  stock: number | null
  codigoBarras: string
  compatibilidades: string[]
  tipo: string
  stockMinimo: number
  ubicacion: string
  imagenUrl: string
  imagenThumbnailUrl: string
}

export interface OperacionCaptura {
  solicitudCreacionId: string
  idempotenciaStockId: string
  productoCreadoId: string | null
  pasosCompletados: Array<'PRODUCTO' | 'CODIGO_BARRAS' | 'VINCULO_CATALOGO' | 'STOCK'>
}

export interface PendienteCapturaV2 {
  version: 2
  id: string
  codigoEscaneado: string
  origen: OrigenCaptura
  productoId: string | null
  catalogoProductoId: string | null
  original: DatosRevisionCaptura
  propuesta: DatosRevisionCaptura
  motivos: MotivoRevisionCaptura[]
  observaciones: string
  estado: EstadoPendienteCaptura
  errores: string[]
  operacion: OperacionCaptura
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
}

export interface BorradorRevisionCaptura {
  codigoEscaneado: string
  origen: OrigenCaptura
  producto: Producto | null
  catalogo: ArticuloCatalogoVenta | null
  original: DatosRevisionCaptura
  propuesta: DatosRevisionCaptura
  motivos: MotivoRevisionCaptura[]
  observaciones: string
  pendienteId: string | null
  operacion: OperacionCaptura
}

export const MOTIVOS_REVISION_CAPTURA: Array<{ valor: MotivoRevisionCaptura; etiqueta: string }> = [
  { valor: 'PRECIO', etiqueta: 'Precio' },
  { valor: 'COSTO', etiqueta: 'Costo' },
  { valor: 'NOMBRE', etiqueta: 'Nombre' },
  { valor: 'COMPATIBILIDAD', etiqueta: 'Compatibilidad' },
  { valor: 'CODIGO', etiqueta: 'Código' },
  { valor: 'EXISTENCIAS', etiqueta: 'Existencias' },
  { valor: 'IMAGEN', etiqueta: 'Imagen' },
  { valor: 'OTRO', etiqueta: 'Otro' },
]
