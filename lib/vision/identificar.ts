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

// Lo que el modelo debe extraer de la foto. Separado en:
//   - Observaciones físicas (lo que se ve: material, color, componentes…).
//   - Lectura de etiqueta (texto impreso: marca, modelo, códigos).
//   - Hipótesis de identidad (tipo_pieza, función, nombres comerciales posibles).
//   - Nivel de incertidumbre global.
// Nunca compatibilidades ni modelos no visibles. Si no es claro: null o lista vacía.
export const ObservacionVisionSchema = z.object({
  // Hipótesis de identidad (basadas en apariencia + función inferida)
  tipo_pieza: z.string().max(80).nullable(),
  funcion_probable: z.string().max(160).nullable(),
  nombres_comerciales_posibles: z.array(z.string().max(60)).max(5),
  // Rasgos físicos observables
  material: z.string().max(80).nullable(),
  color_principal: z.string().max(40).nullable(),
  color_secundario: z.string().max(40).nullable(),
  componentes_visibles: z.array(z.string().max(60)).max(6),
  tipo_montaje: z.string().max(80).nullable(),
  cantidad_piezas: z.number().int().min(1).max(20).nullable(),
  medidas: z.string().max(120).nullable(),
  lado: z.enum(['izquierdo', 'derecho']).nullable(),
  conectores: z.string().max(120).nullable(),
  numero_pines: z.number().int().min(0).max(99).nullable(),
  // Lectura de etiqueta / texto impreso
  marca: z.string().max(80).nullable(),
  modelo: z.string().max(120).nullable(),
  referencia: z.string().max(80).nullable(),
  codigo_impreso: z.string().max(80).nullable(),
  es_etiqueta_legible: z.boolean(),
  // Búsqueda y descripción libre
  terminos_busqueda: z.array(z.string().max(60)).max(5),
  descripcion: z.string().max(400),
  pistas: z.array(z.string().max(120)).max(5),
  // Autoevaluación — el modelo declara su propia incertidumbre global.
  nivel_incertidumbre: z.enum(['baja', 'media', 'alta']),
})
export type ObservacionVision = z.infer<typeof ObservacionVisionSchema>

const PROMPT = `Eres un asistente de identificación de refacciones de motocicleta para la tienda FAST LOOK.
PRIMERO observa la pieza por su apariencia, construcción y función probable, antes de leer texto o etiquetas.
Describe SOLO lo visible. Nunca inventes compatibilidades, años, modelos ni códigos que no estén impresos.
Separa claramente tres planos:
  1. Rasgos físicos observables: material, color, componentes, tipo de montaje, conectores, medidas si son visibles.
  2. Hipótesis de identidad: "tipo_pieza" en español (ej. "faro delantero LED", "balata delantera", "manubrio touring"),
     "funcion_probable" en una frase, y "nombres_comerciales_posibles" (1 a 5, concretos, no inventados).
  3. Lectura de etiqueta: marca, modelo, referencia, codigo_impreso — SOLO si están escritos en la imagen.
"terminos_busqueda" deben ser 1 a 5 términos cortos para buscar esta pieza en un inventario de motopartes,
priorizando el código impreso si existe, luego tipo_pieza + marca + modelo.
"es_etiqueta_legible" = true sólo si lees texto del empaque o etiqueta con claridad suficiente.
"nivel_incertidumbre" = "baja" sólo si estás seguro de qué pieza es; "media" si el tipo es claro pero el modelo no;
"alta" si no puedes clasificar con confianza. En ese último caso, deja casi todo null y explica en "descripcion".`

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
