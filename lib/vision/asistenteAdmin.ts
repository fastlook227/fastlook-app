import 'server-only'

import type OpenAI from 'openai'
import { zodTextFormat } from 'openai/helpers/zod'
import { z } from 'zod'

// FAST LOOK AI V5.1 · motor de intenciones del chat administrativo.
// Convierte una orden en lenguaje natural en una PROPUESTA ESTRUCTURADA TIPADA.
// Nunca ejecuta: la UI pide confirmación al Admin y los endpoints existentes hacen el cambio real.
//
// Las herramientas disponibles son un contrato cerrado. El modelo elige UNA; su salida se
// valida con zod y un payload inválido se rechaza. Nada de "tool calling" libre: el cliente
// aún ejecuta llamando a las APIs existentes, no la IA directamente.

export const CrearTareaArgs = z.object({
  responsable_nombre: z.string().min(1).max(80),
  descripcion: z.string().min(1).max(600),
  producto_pista: z.string().max(120).nullable(),
  ubicacion: z.string().max(80).nullable(),
  prioridad: z.enum(['baja', 'normal', 'alta']).nullable(),
  fecha_limite: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
})

export const GuardarConocimientoArgs = z.object({
  producto_pista: z.string().min(1).max(120),
  titulo: z.string().min(1).max(160),
  contenido: z.string().min(1).max(4000),
})

export const ConsultaTareasArgs = z.object({
  responsable_nombre: z.string().max(80).nullable(),
  estado: z.enum(['pendiente', 'en_curso', 'completada', 'cancelada']).nullable(),
})

// V5.2 P3: nuevas intenciones de SÓLO LECTURA. No mutan nada.
// consultar_conocimiento → "¿qué debo decirle al cliente de este producto?"
// buscar_productos       → "muéstrame los filtros de aceite"
export const ConsultarConocimientoArgs = z.object({
  producto_pista: z.string().min(1).max(120),
  pregunta: z.string().max(200).nullable(),
})

export const BuscarProductosArgs = z.object({
  termino: z.string().min(1).max(120),
})

// Schema PLANO para OpenAI Structured Outputs. Los discriminated unions se traducen a anyOf y
// Structured Outputs los acepta a veces con restricciones (campo faltante, strict). Un object plano
// con un campo intencion y un subobjeto por tipo es equivalente, más portable, y evita el fallo real
// observado en Preview (500 por el schema rechazado al crear json_schema strict).
const ConsultaLibreArgs = z.object({ respuesta_borrador: z.string().max(1500) })
const NoEntendidoArgs = z.object({ razon: z.string().max(200) })

export const PropuestaBrutaSchema = z.object({
  intencion: z.enum(['crear_tarea', 'guardar_conocimiento', 'consulta_tareas', 'consulta_libre', 'consultar_conocimiento', 'buscar_productos', 'no_entendido']),
  resumen: z.string().max(500),
  pide_confirmacion: z.boolean(),
  // Cada subobjeto siempre está presente (nullable) para cumplir con el "strict" de Structured Outputs.
  // El modelo rellena solo el que corresponde a la intencion elegida.
  crear_tarea: CrearTareaArgs.nullable(),
  guardar_conocimiento: GuardarConocimientoArgs.nullable(),
  consulta_tareas: ConsultaTareasArgs.nullable(),
  consulta_libre: ConsultaLibreArgs.nullable(),
  consultar_conocimiento: ConsultarConocimientoArgs.nullable(),
  buscar_productos: BuscarProductosArgs.nullable(),
  no_entendido: NoEntendidoArgs.nullable(),
})

// La UI espera una propuesta discriminada; normalizamos en el servidor para no cambiar su contrato.
export const PropuestaSchema = z.discriminatedUnion('intencion', [
  z.object({ intencion: z.literal('crear_tarea'), resumen: z.string().max(300), argumentos: CrearTareaArgs, pide_confirmacion: z.literal(true) }),
  z.object({ intencion: z.literal('guardar_conocimiento'), resumen: z.string().max(300), argumentos: GuardarConocimientoArgs, pide_confirmacion: z.literal(true) }),
  z.object({ intencion: z.literal('consulta_tareas'), resumen: z.string().max(300), argumentos: ConsultaTareasArgs, pide_confirmacion: z.literal(false) }),
  z.object({ intencion: z.literal('consulta_libre'), resumen: z.string().max(500), argumentos: z.object({ respuesta_borrador: z.string().max(1500) }), pide_confirmacion: z.literal(false) }),
  z.object({ intencion: z.literal('consultar_conocimiento'), resumen: z.string().max(300), argumentos: ConsultarConocimientoArgs, pide_confirmacion: z.literal(false) }),
  z.object({ intencion: z.literal('buscar_productos'), resumen: z.string().max(300), argumentos: BuscarProductosArgs, pide_confirmacion: z.literal(false) }),
  z.object({ intencion: z.literal('no_entendido'), resumen: z.string().max(300), argumentos: z.object({ razon: z.string().max(200) }), pide_confirmacion: z.literal(false) }),
])
export type Propuesta = z.infer<typeof PropuestaSchema>

export function normalizarPropuesta(bruta: z.infer<typeof PropuestaBrutaSchema>): Propuesta {
  const resumen = (bruta.resumen || '').slice(0, 500)
  if (bruta.intencion === 'crear_tarea') {
    const args = bruta.crear_tarea
    if (!args) throw new Error('PROPUESTA_INCOMPLETA: crear_tarea sin argumentos')
    return { intencion: 'crear_tarea', resumen: resumen.slice(0, 300), argumentos: args, pide_confirmacion: true }
  }
  if (bruta.intencion === 'guardar_conocimiento') {
    const args = bruta.guardar_conocimiento
    if (!args) throw new Error('PROPUESTA_INCOMPLETA: guardar_conocimiento sin argumentos')
    return { intencion: 'guardar_conocimiento', resumen: resumen.slice(0, 300), argumentos: args, pide_confirmacion: true }
  }
  if (bruta.intencion === 'consulta_tareas') {
    const args = bruta.consulta_tareas ?? { responsable_nombre: null, estado: null }
    return { intencion: 'consulta_tareas', resumen: resumen.slice(0, 300), argumentos: args, pide_confirmacion: false }
  }
  if (bruta.intencion === 'consulta_libre') {
    const args = bruta.consulta_libre ?? { respuesta_borrador: resumen }
    return { intencion: 'consulta_libre', resumen, argumentos: args, pide_confirmacion: false }
  }
  if (bruta.intencion === 'consultar_conocimiento') {
    const args = bruta.consultar_conocimiento
    if (!args) throw new Error('PROPUESTA_INCOMPLETA: consultar_conocimiento sin argumentos')
    return { intencion: 'consultar_conocimiento', resumen: resumen.slice(0, 300), argumentos: args, pide_confirmacion: false }
  }
  if (bruta.intencion === 'buscar_productos') {
    const args = bruta.buscar_productos
    if (!args) throw new Error('PROPUESTA_INCOMPLETA: buscar_productos sin argumentos')
    return { intencion: 'buscar_productos', resumen: resumen.slice(0, 300), argumentos: args, pide_confirmacion: false }
  }
  const args = bruta.no_entendido ?? { razon: 'Orden no reconocida' }
  return { intencion: 'no_entendido', resumen: resumen.slice(0, 300), argumentos: args, pide_confirmacion: false }
}

const PROMPT = `Eres el asistente administrativo de FAST LOOK (tienda de motopartes en español).
Tu único trabajo es convertir la orden del dueño en UNA propuesta estructurada, en el esquema dado.
NUNCA ejecutes acciones; alguien revisará y confirmará.

Reglas:
- Si la orden pide asignar una tarea a una persona (ej. "dile a Kaminari que acomode filtros en A1"):
  intencion="crear_tarea". Extrae responsable_nombre (sin apellidos si no vienen), descripcion clara,
  producto_pista (el objeto físico, no la marca sola), ubicacion si aparece (ej. "A1"), prioridad y
  fecha_limite sólo si están explícitas en el mensaje. pide_confirmacion=true.
- Si la orden pide guardar una instrucción comercial para un producto
  (ej. "guarda esta explicación para vender los puños PROTAPER"): intencion="guardar_conocimiento".
  Extrae producto_pista (el producto), titulo corto, contenido con el texto que debe guardarse.
  pide_confirmacion=true.
- Si pregunta por tareas actuales (ej. "¿qué tareas tiene Kaminari?", "muéstrame pendientes"):
  intencion="consulta_tareas". Sin confirmación. responsable_nombre si lo nombra.
- Si pregunta por el conocimiento comercial guardado de un producto (ej. "¿qué le digo al cliente
  sobre los puños PROTAPER?", "¿qué debo preguntar antes de vender este arnés?", "¿para qué sirve esta
  pieza?", "¿con qué moto es compatible?"): intencion="consultar_conocimiento". Extrae producto_pista
  (el producto que menciona) y pregunta opcional con la duda textual. Sin confirmación.
- Si pide listar/encontrar productos del inventario (ej. "muéstrame los filtros de aceite",
  "¿qué puños tenemos?", "busca productos para 150Z"): intencion="buscar_productos". Extrae
  termino con las palabras clave. Sin confirmación.
- Si pregunta por información del negocio pero no requiere cambios (precio, ubicación, cómo vender un
  producto) y no cae en las anteriores: intencion="consulta_libre" con un breve borrador de respuesta
  (sin inventar precios ni compatibilidades; indica que el vendedor debe consultar el inventario).
- Si la orden es ambigua o no encaja: intencion="no_entendido" con razón breve.

NUNCA inventes identificadores (uuid, códigos reales). El responsable y el producto se identifican por
nombre textual; el servidor los resolverá contra las tablas.`

export async function proponerAccion(
  cliente: OpenAI,
  mensaje: string,
  historial: Array<{ rol: 'usuario' | 'asistente'; texto: string }>,
  modelo: string,
  opciones: { signal?: AbortSignal } = {}
): Promise<Propuesta> {
  const historialResumido = historial.slice(-6).map((h) => `${h.rol === 'usuario' ? 'Usuario' : 'Asistente'}: ${h.texto}`).join('\n')
  const resp = await cliente.responses.parse({
    model: modelo,
    input: [{
      role: 'user',
      content: [
        { type: 'input_text', text: PROMPT },
        { type: 'input_text', text: historialResumido ? `Historial reciente:\n${historialResumido}\n\nNueva orden: ${mensaje}` : `Orden: ${mensaje}` },
      ],
    }],
    text: { format: zodTextFormat(PropuestaBrutaSchema, 'propuesta') },
    max_output_tokens: 900,
  }, opciones.signal ? { signal: opciones.signal } : undefined)
  const bruta = PropuestaBrutaSchema.parse(resp.output_parsed)
  return normalizarPropuesta(bruta)
}
