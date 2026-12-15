export type TipoUbicacion = 'ESTABLECIMIENTO' | 'ZONA' | 'MUEBLE' | 'NIVEL' | 'COMPARTIMENTO'
export type RolUbicacion = 'PRINCIPAL' | 'SECUNDARIA' | 'ALMACEN'
export type TipoReporteUbicacion = 'UBICACION_INCORRECTA' | 'NO_LOCALIZADO' | 'OTRO' | 'ESPACIO_LLENO' | 'PRODUCTO_NUEVO' | 'NECESITO_AYUDA'

export interface Ubicacion {
  id: string
  codigo: string
  nombre: string
  tipo: TipoUbicacion
  padre_id: string | null
  instrucciones: string | null
  observaciones: string | null
  foto_ruta: string | null
  miniatura_ruta: string | null
  orden: number
  referencia_3d: Record<string, unknown> | null
  activa: boolean
  version: number
  updated_at: string
  foto_url?: string
  miniatura_url?: string
}

export interface AsignacionUbicacion {
  id: string
  ubicacion_id: string
  producto_id: string
  rol: RolUbicacion
  notas: string | null
  confirmado_at: string | null
  confirmado_por_nombre: string | null
}

export interface ReporteUbicacion {
  id: string
  producto_id: string | null
  ubicacion_id: string | null
  tipo: TipoReporteUbicacion
  comentario: string | null
  estado: 'ABIERTO' | 'RESUELTO'
  creado_por_nombre: string | null
  created_at: string
  resuelto_por_nombre: string | null
  resuelto_at: string | null
  nota_resolucion: string | null
}

export interface PanelUbicaciones {
  es_kikeadmin: boolean
  ubicaciones: Ubicacion[]
  asignaciones: AsignacionUbicacion[]
  alias: { producto_id: string; palabras: string }[]
  reportes: ReporteUbicacion[]
  fotos_disponibles?: boolean
  /** Admin (incluye KIKEADMIN): ve «Asignar lugar». Lo calcula la API; la base vuelve a exigirlo. */
  puede_asignar?: boolean
}

export interface CambioUbicacion {
  entidad: string
  operacion: string
  ubicacion_id: string | null
  producto_id: string | null
  antes: Record<string, unknown> | null
  despues: Record<string, unknown> | null
  actor_nombre: string | null
  created_at: string
}

export type RespuestaSolicitud = 'ENCONTRADO' | 'PARCIAL' | 'SIN_EXISTENCIA' | 'NO_LOCALIZADO' | 'UBICACION_INCORRECTA' | 'NECESITO_AYUDA'
export type EstadoSolicitud = 'ABIERTA' | 'ACEPTADA' | 'RESPONDIDA' | 'FINALIZADA' | 'CANCELADA'
export interface SolicitudBusqueda {
  id: string
  producto_id: string | null
  descripcion: string | null
  cantidad: number | null
  variante: string | null
  prioridad: 'NORMAL' | 'ALTA' | 'URGENTE'
  observaciones: string | null
  requiere_evidencia: boolean
  para_todos: boolean
  estado: EstadoSolicitud
  aceptada_por: string | null
  aceptada_por_nombre: string | null
  aceptada_at: string | null
  respuesta: RespuestaSolicitud | null
  respuesta_comentario: string | null
  respuesta_cantidad: number | null
  respuesta_ubicacion_id: string | null
  evidencia_ruta: string | null
  evidencia_miniatura_ruta: string | null
  evidencia_url?: string
  evidencia_miniatura_url?: string
  respondida_at: string | null
  finalizada_por_nombre: string | null
  finalizada_at: string | null
  nota_final: string | null
  creada_por_nombre: string | null
  created_at: string
  version: number
  destinatarios: { id: string; nombre: string }[]
}
export interface TareasUbicaciones {
  mias: SolicitudBusqueda[]
  todas: SolicitudBusqueda[]
  trabajadores: { id: string; nombre: string; rol: string }[]
}
