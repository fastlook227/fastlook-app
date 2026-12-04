import 'server-only'

import OpenAI from 'openai'

let cliente: OpenAI | null = null

// Se crea al usarse, no al importarse: el build no necesita la clave y una ruta sin clave falla con un error controlado.
export function obtenerOpenAI() {
  if (cliente) return cliente
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('Falta OPENAI_API_KEY. Configúrala en el entorno del servidor.')
  cliente = new OpenAI({ apiKey })
  return cliente
}
