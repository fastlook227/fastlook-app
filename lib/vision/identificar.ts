import 'server-only'

import type OpenAI from 'openai'
import { zodTextFormat } from 'openai/helpers/zod'
import { z } from 'zod'

// Sólo modelos multimodales reales soportados por el repo. El nombre nunca llega desde el navegador:
// siempre se lee de OPENAI_VISION_MODEL en el servidor, se valida aquí, y se rechaza si no está en la lista.
export const MODELOS_PERMITIDOS = ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'] as const
export type ModeloVisionPermitido = (typeof MODELOS_PERMITIDOS)[number]

export class ErrorModeloVision extends Error {
  constructor(public readonly modeloPedido: string) {
    super(`Modelo de visión no permitido: "${modeloPedido}". Permitidos: ${MODELOS_PERMITIDOS.join(', ')}.`)
    this.name = 'ErrorModeloVision'
  }
}

export function exigirModeloVision(nombre: string | undefined | null): ModeloVisionPermitido {
  const n = (nombre || '').trim()
  if (!(MODELOS_PERMITIDOS as readonly string[]).includes(n)) throw new ErrorModeloVision(n)
  return n as ModeloVisionPermitido
}

// Lo que el modelo debe extraer de la foto. Sólo observaciones; nunca compatibilidades ni modelos no visibles.
export const ObservacionVisionSchema = z.object({
  marca: z.string().max(80).nullable(),
  modelo: z.string().max(120).nullable(),
  referencia: z.string().max(80).nullable(),
  codigo_impreso: z.string().max(80).nullable(),
  descripcion: z.string().max(400),
  medidas: z.string().max(120).nullable(),
  lado: z.enum(['izquierdo', 'derecho']).nullable(),
  conectores: z.string().max(120).nullable(),
  numero_pines: z.number().int().min(0).max(99).nullable(),
  terminos_busqueda: z.array(z.string().max(60)).max(5),
  es_etiqueta_legible: z.boolean(),
  pistas: z.array(z.string().max(120)).max(5),
})
export type ObservacionVision = z.infer<typeof ObservacionVisionSchema>

const PROMPT = `Eres un asistente de identificación de refacciones de motocicleta para la tienda FAST LOOK.
Observa la foto y describe SOLO lo que es visible. Nunca inventes compatibilidades, años ni modelos que no estén impresos.
Si un dato no es claro, deja null. "terminos_busqueda" deben ser 1 a 5 términos cortos en español para buscar esta pieza en un inventario, priorizando el código impreso si existe, después marca y nombre genérico de la pieza (ejemplo: "balata delantera italika ft150").
"es_etiqueta_legible" = true sólo si lees texto del empaque o etiqueta con claridad.`

export async function identificarImagen(
  cliente: OpenAI,
  imagenBase64: string,
  mimeType: string,
  modelo: string,
  opciones: { signal?: AbortSignal } = {}
): Promise<ObservacionVision> {
  const resp = await cliente.responses.parse({
    model: modelo,
    input: [{
      role: 'user',
      content: [
        { type: 'input_text', text: PROMPT },
        { type: 'input_image', image_url: `data:${mimeType};base64,${imagenBase64}`, detail: 'auto' },
      ],
    }],
    text: { format: zodTextFormat(ObservacionVisionSchema, 'observacion_vision') },
    max_output_tokens: 800,
  }, opciones.signal ? { signal: opciones.signal } : undefined)
  return ObservacionVisionSchema.parse(resp.output_parsed)
}
