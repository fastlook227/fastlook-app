export type RolUsuario = 'Admin' | 'Vendedor'

export interface PerfilUsuario {
  id: string
  correo: string
  nombre: string
  rol: RolUsuario
  activo: boolean
}

export type Tab =
  | 'precios'
  | 'venta'
  | 'devoluciones'
  | 'stock'
  | 'cascos'
  | 'ia'
  | 'clientes'
  | 'inventario'
  | 'corte'
  | 'proveedores'
  | 'compras'
  | 'movimientos'
  | 'dashboard'
  | 'usuarios'
  | 'productos-personalizados'
  | 'check-in'
  | 'interphone'
  | 'faltantes'
  | 'cajas-tianguis'
  | 'entregas-proximas'
  | 'pos-config'
  | 'catalogo-proveedores'
  | 'ubicaciones'
  | 'captura'
  | 'fast-look-ai'

export interface Producto {
  id: string
  codigo: string
  codigo_barras?: string | null
  nombre: string
  tipo: string
  precio: number
  costo: number | null
  stock: number
  stock_minimo: number
  ubicacion: string
  proveedor: string
  imagen_url: string
  imagen_thumbnail_url?: string | null
  usar_imagen_principal?: boolean | null
  talla?: string | null
  certificacion?: string | null
  archivado?: boolean | null
  [key: string]: unknown
}

export interface CarritoItem extends Producto {
  cantidad: number
}

export type TipoProductoPersonalizado = 'CADENA' | 'ESTRELLA' | 'PINON' | 'KIT_SPROCKET' | 'SERVICIO_MOTO'
export type ConfiguracionPersonalizada = Record<string, unknown>
export type MotivoPrecio = 'PROMOCION' | 'DESCUENTO_CLIENTE' | 'AJUSTE_COMERCIAL' | 'CANDIDATO_PRECIO_OFICIAL'
export interface LineaInventario { tipoLinea: 'inventario'; producto: Producto; cantidad: number; precioUnitarioCobrado?: number; motivoPrecio?: MotivoPrecio }
export interface LineaPersonalizada { tipoLinea: 'personalizado'; idLocal: string; tipoPersonalizado: TipoProductoPersonalizado; nombre: string; resumen: string; configuracion: ConfiguracionPersonalizada; precioUnitarioMostrado: number; cantidad: number }
export interface LineaCatalogoProveedor { tipoLinea: 'catalogo'; idLocal: string; catalogoProductoId: string; codigo: string; nombre: string; proveedor: string; imagenUrl?: string | null; imagenThumbnailUrl?: string | null; precioLista: number; precioUnitarioCobrado: number; motivoPrecio?: MotivoPrecio; cantidad: number }
export type CarritoLinea = LineaInventario | LineaPersonalizada | LineaCatalogoProveedor

export interface VentaPersonalizada {
  id: string
  ticket_id: string
  folio: string
  tipo_personalizado: TipoProductoPersonalizado
  nombre: string
  resumen: string
  configuracion: ConfiguracionPersonalizada
  precio_unitario: number | string
  cantidad: number | string
  total: number | string
  costo_unitario: number | null
  metodo_pago: string
  created_at: string
}

export interface Venta {
  id: string
  created_at: string
  ticket_id?: string | null
  folio?: string | null
  producto_id?: string | null
  codigo?: string
  nombre?: string
  precio?: number | string
  costo_unitario?: number | null
  cantidad?: number | string
  total?: number | string
  metodo_pago?: string
  [key: string]: unknown
}

export interface Proveedor {
  id: string
  nombre: string
  telefono: string
  productos: string
  tiempo_entrega: string
  notas: string
  [key: string]: unknown
}

export interface MovimientoInventario {
  id: string
  created_at: string
  producto_id?: string
  codigo?: string
  nombre?: string
  tipo_movimiento?: string
  cantidad?: number | string
  stock_anterior?: number | string
  stock_nuevo?: number | string
  nota?: string
  ticket_id?: string | null
  folio?: string | null
  metodo_pago?: string | null
  total?: number | string | null
  efectivo_recibido?: number | string | null
  cambio?: number | string | null
  es_ticket?: boolean
  pendiente_conciliacion?: boolean
  lineas_ticket?: Array<{ id: string; nombre: string; codigo?: string | null; cantidad: number | string; personalizada: boolean; externa?: boolean }>
  devoluciones_ticket?: { total: number; operaciones: number }
  [key: string]: unknown
}

export interface CorteCaja {
  id: string
  created_at?: string
  fecha_inicio?: string
  fecha_fin?: string
  total?: number | string
  ganancia?: number | string
  efectivo?: number | string
  transferencia?: number | string
  tarjeta?: number | string
  ventas_brutas?: number | string | null
  total_devoluciones?: number | string | null
  ventas_netas?: number | string | null
  ganancia_bruta?: number | string | null
  utilidad_revertida?: number | string | null
  ganancia_neta?: number | string | null
  numero_tickets?: number | null
  numero_devoluciones?: number | null
  productos_devueltos?: number | string | null
  efectivo_bruto?: number | string | null
  efectivo_devuelto?: number | string | null
  efectivo_neto?: number | string | null
  transferencia_bruta?: number | string | null
  transferencia_devuelta?: number | string | null
  transferencia_neta?: number | string | null
  tarjeta_bruta?: number | string | null
  tarjeta_devuelta?: number | string | null
  tarjeta_neta?: number | string | null
  [key: string]: unknown
}

export interface Cliente {
  id: string
  nombre: string
  numero: string
  moto: string
  deuda: number
  [key: string]: unknown
}

export interface MovimientoCliente {
  id: string
  created_at: string
  cliente_id: string
  tipo?: string
  monto?: number | string
  nota?: string
  [key: string]: unknown
}

export interface FormProducto {
  id: string
  codigo: string
  nombre: string
  tipo: string
  precio: string | number
  costo: string | number
  stock: string | number
  stock_minimo: string | number
  ubicacion: string
  proveedor: string
  imagen_url: string
  imagen_thumbnail_url?: string
  usar_imagen_principal?: boolean
}

export interface FormProveedor {
  id: string
  nombre: string
  telefono: string
  productos: string
  tiempo_entrega: string
  notas: string
}

export interface FormCliente {
  id: string
  nombre: string
  numero: string
  moto: string
  deuda: string | number
}

export interface ResumenVentas {
  total: number
  productosVendidos: number
  numeroVentas: number
  ganancia: number
  metodos: Record<string, number>
}
