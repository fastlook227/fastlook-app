import 'server-only'

import type OpenAI from 'openai'
import { zodTextFormat } from 'openai/helpers/zod'
import { z } from 'zod'
import type { CandidatoVision } from '@/lib/vision/matching'

// Comparación visual multimodal: la foto del usuario contra las fotos existentes de los candidatos del inventario.
// Devuelve un re-ranking con un comentario breve por candidato. No inventa compatibilidades; si ninguna foto se parece,
// todas devuelven es_match=false y la lista queda tal cual (el UI muestra la razón visual, no una falsa confirmación).

const MAX_CANDIDATOS = 5
const COMENTARIO_MAX = 160

const RankingItemSchema = z.object({
  id_candidato: z.string().max(80),
  es_match: z.boolean(),
  comentario: z.string().max(COMENTARIO_MAX),
})
export const RankingVisualSchema = z.object({ ranking: z.array(RankingItemSchema).max(MAX_CANDIDATOS) })
export type RankingVisual = z.infer<typeof RankingVisualSchema>

const PROMPT = `Compara la primera foto (la pieza del cliente) contra las siguientes fotos del inventario. Para cada candidato
indica si visualmente corresponde al mismo producto (misma silueta, color, conectores, componentes, montaje) y añade un
comentario corto en español con la razón concreta (ej. "mismo faro LED hexagonal", "balata de distinto perfil", "color y
piezas no coinciden"). No inventes compatibilidades; si ninguno coincide marca todos es_match=false. Usa exactamente el
id_candidato que aparece junto a cada foto.`

export async function compararVisualmente(
  cliente: OpenAI,
  imagenBase64: string,
  mimeType: string,
  candidatos: CandidatoVision[],
  modelo: string,
  opciones: { signal?: AbortSignal } = {}
): Promise<CandidatoVision[]> {
  const conFoto = candidatos.filter((c) => !!c.imagen_url).slice(0, MAX_CANDIDATOS)
  if (conFoto.length === 0) return candidatos

  const content: Array<{ type: 'input_text'; text: string } | { type: 'input_image'; image_url: string; detail: 'auto' }> = [
    { type: 'input_text', text: PROMPT },
    { type: 'input_image', image_url: `data:${mimeType};base64,${imagenBase64}`, detail: 'auto' },
  ]
  for (const c of conFoto) {
    content.push({ type: 'input_text', text: `id_candidato=${c.producto.id} nombre="${c.producto.nombre}" codigo="${c.producto.codigo}"` })
    content.push({ type: 'input_image', image_url: c.imagen_url!, detail: 'auto' })
  }

  const resp = await cliente.responses.parse({
    model: modelo,
    input: [{ role: 'user', content }],
    text: { format: zodTextFormat(RankingVisualSchema, 'ranking_visual') },
    max_output_tokens: 600,
  }, opciones.signal ? { signal: opciones.signal } : undefined)
  const data = RankingVisualSchema.parse(resp.output_parsed)

  const porId = new Map(data.ranking.map((r) => [r.id_candidato, r]))
  // Anota comentario sobre TODOS los candidatos evaluados; re-etiqueta a 'visual' solo los que el modelo confirma, sin
  // sobrescribir tipos más confiables (codigo_barras_exacto, codigo_interno_exacto, ambiguo se dejan intactos).
  const anotados: CandidatoVision[] = candidatos.map((c) => {
    const r = porId.get(c.producto.id)
    if (!r) return c
    const preserva = c.tipo === 'codigo_barras_exacto' || c.tipo === 'codigo_interno_exacto' || c.tipo === 'ambiguo'
    return {
      ...c,
      comentario_visual: r.comentario,
      tipo: preserva ? c.tipo : r.es_match ? 'visual' : c.tipo,
    }
  })

  // Re-ranking: los es_match=true primero (en el orden del modelo), después el resto manteniendo orden original.
  const prioridad = new Map<string, number>()
  data.ranking.forEach((r, i) => { if (r.es_match) prioridad.set(r.id_candidato, i) })
  return [...anotados].sort((a, b) => {
    const pa = prioridad.get(a.producto.id), pb = prioridad.get(b.producto.id)
    if (pa === undefined && pb === undefined) return 0
    if (pa === undefined) return 1
    if (pb === undefined) return -1
    return pa - pb
  })
}
