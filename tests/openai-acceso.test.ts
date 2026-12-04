// Acceso a OpenAI: ejecuta las rutas reales (/api/ia/prueba y /api/asistente/interpretar) con su validación de sesión real.
// Supabase y OpenAI se simulan interceptando fetch: ninguna solicitud sale a la red y se cuenta cada llamada a OpenAI.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const RAIZ = new URL('../', import.meta.url)
const rutaRaiz = fileURLToPath(RAIZ)
registerHooks({
  resolve(especificador, contexto, siguiente) {
    if (especificador === 'server-only') return { url: 'data:text/javascript,export{}', shortCircuit: true }
    if (especificador.startsWith('@/')) {
      const base = fileURLToPath(new URL(especificador.slice(2), RAIZ))
      const archivo = ['.ts', '.tsx', '/index.ts'].map((ext) => base + ext).find((ruta) => existsSync(ruta))
      if (archivo) return { url: pathToFileURL(archivo).href, shortCircuit: true }
    }
    // Paquetes CommonJS sin mapa de exports (next/server) necesitan la extensión en ESM; el bundler de Next la resuelve solo.
    try { return siguiente(especificador, contexto) } catch (error) { if (/^next\//.test(especificador)) return siguiente(`${especificador}.js`, contexto); throw error }
  },
  load(url, contexto, siguiente) {
    // TypeScript del proyecto con transformación completa (p. ej. propiedades en constructor de ErrorAutenticacion).
    if (url.startsWith('file:') && /\.tsx?$/.test(url) && fileURLToPath(url).startsWith(rutaRaiz) && !url.includes('node_modules'))
      return { format: 'module', source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }), shortCircuit: true }
    return siguiente(url, contexto)
  },
})

const KIKEADMIN = '11111111-1111-4111-8111-111111111111'
const PERFILES: Record<string, { id: string; correo: string; nombre: string; rol: string; activo: boolean }> = {
  'token-kikeadmin': { id: KIKEADMIN, correo: 'kike@fastlook.test', nombre: 'KIKEADMIN', rol: 'Admin', activo: true },
  'token-admin': { id: '22222222-2222-4222-8222-222222222222', correo: 'admin@fastlook.test', nombre: 'Otro admin', rol: 'Admin', activo: true },
  'token-vendedor': { id: '33333333-3333-4333-8333-333333333333', correo: 'vende@fastlook.test', nombre: 'Vendedor', rol: 'Vendedor', activo: true },
  'token-kike-inactivo': { id: KIKEADMIN, correo: 'kike@fastlook.test', nombre: 'KIKEADMIN', rol: 'Admin', activo: false },
}
let llamadasOpenAI = 0
globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
  const solicitud = new Request(entrada, init), url = new URL(solicitud.url)
  const token = (solicitud.headers.get('authorization') || '').replace(/^Bearer /, '')
  const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
  if (url.hostname === 'api.openai.com') {
    llamadasOpenAI++
    return json({ id: 'resp_prueba', object: 'response', status: 'completed', output: [{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'conexión correcta', annotations: [] }] }] })
  }
  if (url.hostname.endsWith('.supabase.co') && url.pathname === '/auth/v1/user')
    return PERFILES[token] ? json({ id: PERFILES[token].id, aud: 'authenticated', role: 'authenticated', email: PERFILES[token].correo }) : json({ code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' }, 401)
  if (url.hostname.endsWith('.supabase.co') && url.pathname === '/rest/v1/usuarios') {
    const perfil = PERFILES[token]
    return (solicitud.headers.get('accept') || '').includes('vnd.pgrst.object') ? json(perfil ?? null) : json(perfil ? [perfil] : [])
  }
  throw new Error(`Solicitud de red inesperada en la prueba: ${url.href}`)
}) as typeof fetch

process.env.KIKEADMIN_USER_ID = KIKEADMIN
delete process.env.OPENAI_API_KEY
// @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
const prueba = await import('../app/api/ia/prueba/route.ts')
// @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
const interpretar = await import('../app/api/asistente/interpretar/route.ts')
const llamar = async (ruta: { POST: (r: Request) => Promise<Response> }, token?: string, cuerpo: unknown = {}) => {
  const respuesta = await ruta.POST(new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(cuerpo) }))
  return { status: respuesta.status, cuerpo: await respuesta.json() as { ok?: boolean; mensaje?: string } }
}
const sinGasto = async (fn: () => Promise<void>) => { const antes = llamadasOpenAI; await fn(); assert.equal(llamadasOpenAI, antes, 'no debe llamar a OpenAI') }

test('importar el cliente de OpenAI sin clave no rompe el build', async () => {
  // @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
  await assert.doesNotReject(import('../lib/openai.ts'))
})

test('/api/ia/prueba: sin sesión → 401 sin llamar a OpenAI', () => sinGasto(async () => {
  assert.equal((await llamar(prueba)).status, 401)
  assert.equal((await llamar(prueba, 'token-falso')).status, 401)
}))

test('/api/ia/prueba: vendedor → 403 sin llamar a OpenAI', () => sinGasto(async () => {
  const r = await llamar(prueba, 'token-vendedor'); assert.equal(r.status, 403); assert.equal(r.cuerpo.ok, false)
}))

test('/api/ia/prueba: otro administrador → 403 sin llamar a OpenAI', () => sinGasto(async () => {
  const r = await llamar(prueba, 'token-admin'); assert.equal(r.status, 403); assert.match(r.cuerpo.mensaje || '', /KIKEADMIN/)
}))

test('/api/ia/prueba: KIKEADMIN inactivo → 403', () => sinGasto(async () => {
  assert.equal((await llamar(prueba, 'token-kike-inactivo')).status, 403)
}))

test('/api/ia/prueba: sin KIKEADMIN_USER_ID configurado nadie entra (falla cerrada)', () => sinGasto(async () => {
  delete process.env.KIKEADMIN_USER_ID
  try { assert.equal((await llamar(prueba, 'token-kikeadmin')).status, 403) } finally { process.env.KIKEADMIN_USER_ID = KIKEADMIN }
}))

test('/api/ia/prueba: KIKEADMIN sin OPENAI_API_KEY → error controlado, sin exponer detalles', () => sinGasto(async () => {
  const r = await llamar(prueba, 'token-kikeadmin')
  assert.equal(r.status, 500); assert.equal(r.cuerpo.mensaje, 'No fue posible completar la prueba de IA.')
}))

test('/api/ia/prueba: KIKEADMIN con clave → 200 y una sola llamada a OpenAI', async () => {
  process.env.OPENAI_API_KEY = 'sk-prueba-local'
  const antes = llamadasOpenAI, r = await llamar(prueba, 'token-kikeadmin')
  assert.equal(r.status, 200); assert.deepEqual(r.cuerpo, { ok: true, mensaje: 'conexión correcta' }); assert.equal(llamadasOpenAI, antes + 1)
})

test('/api/asistente/interpretar: sin sesión o con token inválido → 401 sin llamar a OpenAI', () => sinGasto(async () => {
  assert.equal((await llamar(interpretar, undefined, { mensaje: 'precio de aceite' })).status, 401)
  assert.equal((await llamar(interpretar, 'token-falso', { mensaje: 'precio de aceite' })).status, 401)
}))

test('/api/asistente/interpretar: usuario inactivo → 403 sin llamar a OpenAI', () => sinGasto(async () => {
  assert.equal((await llamar(interpretar, 'token-kike-inactivo', { mensaje: 'precio de aceite' })).status, 403)
}))

// Auditoría estática: toda ruta que use OpenAI valida la sesión antes; la clave nunca llega al navegador.
const archivos = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const r = `${dir}/${n}`; return statSync(r).isDirectory() ? (n === 'node_modules' ? [] : archivos(r)) : [r] })
test('ninguna ruta consume OpenAI sin validar sesión, y la clave no se expone al cliente', () => {
  const codigo = ['app', 'components', 'lib', 'utils'].flatMap((d) => archivos(fileURLToPath(new URL(d, RAIZ)))).filter((r) => /\.(ts|tsx)$/.test(r))
  const usanOpenAI = codigo.filter((r) => /from '(@\/lib\/openai|openai)'/.test(readFileSync(r, 'utf8')) && !r.endsWith('lib/openai.ts'))
  assert.deepEqual(usanOpenAI.map((r) => r.slice(rutaRaiz.length).replace(/\\/g, '/')).sort(), ['app/api/asistente/interpretar/route.ts', 'app/api/ia/prueba/route.ts'])
  for (const ruta of usanOpenAI) {
    const fuente = readFileSync(ruta, 'utf8'), guardia = fuente.search(/await (obtenerPerfilAutenticado|exigirAdministrador|exigirKikeadminNomina)\(request\)/), uso = fuente.indexOf('obtenerOpenAI()')
    assert.ok(guardia > 0 && uso > guardia, `${ruta}: valida la sesión antes de usar OpenAI`)
  }
  for (const ruta of codigo) {
    const fuente = readFileSync(ruta, 'utf8')
    assert.doesNotMatch(fuente, /NEXT_PUBLIC_OPENAI/, ruta)
    if (/^['"]use client['"]/.test(fuente)) assert.doesNotMatch(fuente, /OPENAI_API_KEY|@\/lib\/openai|from 'openai'/, ruta)
  }
  assert.match(readFileSync(new URL('lib/openai.ts', RAIZ), 'utf8'), /^import 'server-only'/)
})
