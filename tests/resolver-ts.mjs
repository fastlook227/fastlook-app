// Para pruebas: el código de la app importa sin extensión (./mapa3d, @/…); Node necesita la ruta exacta del .ts.
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const RAIZ = fileURLToPath(new URL('../', import.meta.url))
registerHooks({
  resolve(especificador, contexto, siguiente) {
    const base = especificador.startsWith('@/') ? join(RAIZ, especificador.slice(2))
      : especificador.startsWith('.') && contexto.parentURL?.startsWith('file:') && !/\.[cm]?[jt]sx?$/.test(especificador) ? join(dirname(fileURLToPath(contexto.parentURL)), especificador) : null
    const archivo = base && ['.ts', '.tsx'].map((ext) => base + ext).find((ruta) => existsSync(ruta))
    return archivo ? { url: pathToFileURL(archivo).href, shortCircuit: true } : siguiente(especificador, contexto)
  },
})
