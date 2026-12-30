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

export const PropuestaSchema = z.discriminatedUnion('intencion', [
  z.object({ intencion: z.literal('crear_tarea'), resumen: z.string().max(300), argumentos: CrearTareaArgs, pide_confirmacion: z.literal(true) }),
  z.object({ intencion: z.literal('guardar_conocimiento'), resumen: z.string().max(300), argumentos: GuardarConocimientoArgs, pide_confirmacion: z.literal(true) }),
  z.object({ intencion: z.literal('consulta_tareas'), resumen: z.string().max(300), argumentos: ConsultaTareasArgs, pide_confirmacion: z.literal(false) }),
  z.object({ intencion: z.literal('consulta_libre'), resumen: z.string().max(500), argumentos: z.object({ respuesta_borrador: z.string().max(1500) }), pide_confirmacion: z.literal(false) }),
  z.object({ intencion: z.literal('no_entendido'), resumen: z.string().max(300), argumentos: z.object({ razon: z.string().max(200) }), pide_confirmacion: z.literal(false) }),
])
export type Propuesta = z.infer<typeof PropuestaSchema>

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
- Si pregunta por información del negocio pero no requiere cambios (precio, ubicación, cómo vender un
  producto): intencion="consulta_libre" con un breve borrador de respuesta (sin inventar precios ni
  compatibilidades; indica que el vendedor debe consultar el inventario).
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
    text: { format: zodTextFormat(PropuestaSchema, 'propuesta') },
    max_output_tokens: 600,
  }, opciones.signal ? { signal: opciones.signal } : undefined)
  return PropuestaSchema.parse(resp.output_parsed)
}
