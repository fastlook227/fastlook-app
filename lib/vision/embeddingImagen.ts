import 'server-only'

import { createHash } from 'node:crypto'

// Embeddings visuales para el índice de FAST LOOK Vision V4.
//
// IMPORTANTE: OpenAI NO ofrece embeddings de imagen. Un embedding de TEXTO sobre una descripción
// generada por el modelo multimodal NO es un embedding visual: dos fotos distintas con la misma
// descripción quedarían pegadas, y dos fotos iguales con descripciones diferentes se alejarían.
// Por eso aquí sólo aceptamos proveedores que tomen bytes de imagen reales.
//
// Selección por env VISION_EMBEDDING_PROVIDER:
//   - "cohere"  → Cohere embed-v3 (image). Dim 1024. ~$0.10 / 1M tokens equivalentes de imagen.
//   - "vertex"  → Google Vertex AI multimodalembedding@001. Dim 1408. ~$0.0001 / imagen.
//   - "none"    → default; lanza un error claro para evitar cualquier consumo accidental.
//
// Hasta que el dueño apruebe un proveedor y provea credenciales, el default sigue siendo "none":
// la infraestructura está lista, pero ninguna llamada facturable se dispara sin autorización.

export type ProveedorEmbedding = 'cohere' | 'vertex' | 'none'

export interface Embedding {
  vector: number[]
  modelo: string
  version: string
  dim: number
}

export class EmbeddingNoConfigurado extends Error {
  constructor(public readonly proveedor: ProveedorEmbedding) {
    super(`Proveedor de embeddings visuales no configurado («${proveedor}»). Define VISION_EMBEDDING_PROVIDER y sus credenciales.`)
    this.name = 'EmbeddingNoConfigurado'
  }
}

export function proveedorConfigurado(): ProveedorEmbedding {
  const v = (process.env.VISION_EMBEDDING_PROVIDER || 'none').trim().toLowerCase()
  if (v === 'cohere' || v === 'vertex') return v
  return 'none'
}

export function hashImagen(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex').slice(0, 32)
}

// Normaliza a longitud unitaria (coseno estable aunque el proveedor no lo entregue normalizado).
function normalizar(vec: number[]): number[] {
  let suma = 0
  for (const v of vec) suma += v * v
  const n = Math.sqrt(suma) || 1
  return vec.map((v) => v / n)
}

async function generarCohere(buffer: Buffer, mime: string): Promise<Embedding> {
  const apiKey = process.env.COHERE_API_KEY
  if (!apiKey) throw new EmbeddingNoConfigurado('cohere')
  const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`
  const resp = await fetch('https://api.cohere.com/v2/embed', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: 'embed-v4.0', input_type: 'image', embedding_types: ['float'], images: [dataUrl] }),
  })
  if (!resp.ok) throw new Error(`Cohere embed falló: ${resp.status}`)
  const data = await resp.json() as { embeddings?: { float?: number[][] } }
  const vec = data.embeddings?.float?.[0]
  if (!Array.isArray(vec) || vec.length === 0) throw new Error('Cohere embed devolvió respuesta vacía')
  return { vector: normalizar(vec), modelo: 'cohere/embed-v4.0', version: 'image-v1', dim: vec.length }
}

async function generarVertex(_buffer: Buffer, _mime: string): Promise<Embedding> {
  // Stub documentado: Vertex requiere OAuth2 service-account y región; se deja para una segunda fase
  // cuando el dueño apruebe el gasto y aprovisione la cuenta de servicio en GOOGLE_APPLICATION_CREDENTIALS.
  // Endpoint: POST .../publishers/google/models/multimodalembedding@001:predict con {image:{bytesBase64Encoded}}.
  // Dim 1408. Hay que ajustar la dimensión del SQL si se adopta este proveedor.
  throw new EmbeddingNoConfigurado('vertex')
}

// Generar embedding de una imagen en bytes. Lanza EmbeddingNoConfigurado si el proveedor es 'none' o faltan credenciales.
export async function generarEmbeddingImagen(buffer: Buffer, mime: string): Promise<Embedding> {
  const proveedor = proveedorConfigurado()
  if (proveedor === 'cohere') return generarCohere(buffer, mime)
  if (proveedor === 'vertex') return generarVertex(buffer, mime)
  throw new EmbeddingNoConfigurado('none')
}
