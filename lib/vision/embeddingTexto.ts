import 'server-only'

import { createHash } from 'node:crypto'

// FAST LOOK Vision V5.2 · embeddings de TEXTO para búsqueda semántica del catálogo.
//
// Separado del índice visual (embeddingImagen.ts) porque texto ≠ imagen: distinta modalidad,
// distinta dimensión, distinto proveedor. Dos productos con nombres parecidos pero fotos
// diferentes deben quedar cerca aquí y no en el índice visual.
//
// Proveedor por env TEXTO_EMBEDDING_PROVIDER:
//   - "openai" → text-embedding-3-small. Dim 1536. $0.02 / 1M tokens.
//   - "none"   → default; lanza error claro. Sin consumo accidental.
//
// Ya hay OPENAI_API_KEY en el proyecto (misma clave que visión). No se exige una nueva.

export type ProveedorTextoEmbedding = 'openai' | 'none'

export interface EmbeddingTexto {
  vector: number[]
  modelo: string
  version: string
  dim: number
}

export class EmbeddingTextoNoConfigurado extends Error {
  constructor(public readonly proveedor: ProveedorTextoEmbedding) {
    super(`Proveedor de embeddings de texto no configurado («${proveedor}»). Define TEXTO_EMBEDDING_PROVIDER=openai.`)
    this.name = 'EmbeddingTextoNoConfigurado'
  }
}

export function proveedorTextoConfigurado(): ProveedorTextoEmbedding {
  const v = (process.env.TEXTO_EMBEDDING_PROVIDER || 'none').trim().toLowerCase()
  if (v === 'openai') return v
  return 'none'
}

// Construye el texto representativo de un producto. Lo que entre aquí es lo que el embedding
// "entiende". Cambios en estas columnas invalidan el hash y disparan reindexado.
export function textoProducto(p: { nombre: string | null; codigo: string | null; tipo: string | null; proveedor: string | null }): string {
  const partes = [p.nombre, p.tipo, p.codigo, p.proveedor].map((v) => (v || '').trim()).filter(Boolean)
  return partes.join(' · ')
}

export function hashTexto(texto: string): string {
  return createHash('sha256').update(texto).digest('hex').slice(0, 32)
}

function normalizar(vec: number[]): number[] {
  let suma = 0
  for (const v of vec) suma += v * v
  const n = Math.sqrt(suma) || 1
  return vec.map((v) => v / n)
}

async function generarOpenAI(textos: string[]): Promise<EmbeddingTexto[]> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new EmbeddingTextoNoConfigurado('openai')
  const resp = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: 'text-embedding-3-small', input: textos }),
  })
  if (!resp.ok) throw new Error(`OpenAI embeddings falló: ${resp.status}`)
  const data = await resp.json() as { data?: Array<{ embedding?: number[] }> }
  const items = data.data
  if (!Array.isArray(items) || items.length !== textos.length) throw new Error('OpenAI embeddings devolvió respuesta incompleta')
  return items.map((item) => {
    const vec = item.embedding
    if (!Array.isArray(vec) || vec.length === 0) throw new Error('OpenAI embeddings devolvió vector vacío')
    return { vector: normalizar(vec), modelo: 'openai/text-embedding-3-small', version: 'v1', dim: vec.length }
  })
}

// Generar embedding de UN texto. Lanza EmbeddingTextoNoConfigurado si proveedor es 'none'.
export async function generarEmbeddingTexto(texto: string): Promise<EmbeddingTexto> {
  const proveedor = proveedorTextoConfigurado()
  if (proveedor === 'openai') {
    const [uno] = await generarOpenAI([texto])
    return uno
  }
  throw new EmbeddingTextoNoConfigurado('none')
}

// Generar embeddings de un lote. Más barato por llamada que uno-a-uno en el cat. inicial.
export async function generarEmbeddingTextoLote(textos: string[]): Promise<EmbeddingTexto[]> {
  const proveedor = proveedorTextoConfigurado()
  if (proveedor === 'openai') return generarOpenAI(textos)
  throw new EmbeddingTextoNoConfigurado('none')
}
