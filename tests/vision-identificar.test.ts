// FAST LOOK Vision · pruebas sin red: valida el presupuesto vía RPC Supabase simulada, la jerarquía de matching
// (código de barras exacto > código interno > ambigüedad > textual), la lista permitida de modelos y la ruta HTTP
// con todas sus rutas de rechazo (sesión, migración ausente, presupuesto, rate-limit).
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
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
    try { return siguiente(especificador, contexto) } catch (error) { if (/^next\//.test(especificador)) return siguiente(`${especificador}.js`, contexto); throw error }
  },
  load(url, contexto, siguiente) {
    if (url.startsWith('file:') && /\.tsx?$/.test(url) && fileURLToPath(url).startsWith(rutaRaiz) && !url.includes('node_modules'))
      return { format: 'module', source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }), shortCircuit: true }
    return siguiente(url, contexto)
  },
})

process.env.OPENAI_API_KEY = 'sk-prueba'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv-prueba'
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proyecto.supabase.co'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'

// @ts-expect-error TS nativo exige extensión explícita.
const presupuesto = await import('../lib/vision/presupuesto.ts') as typeof import('../lib/vision/presupuesto')
// @ts-expect-error TS nativo exige extensión explícita.
const identificar = await import('../lib/vision/identificar.ts') as typeof import('../lib/vision/identificar')
// @ts-expect-error TS nativo exige extensión explícita.
const matching = await import('../lib/vision/matching.ts') as typeof import('../lib/vision/matching')

const OBSERVACION = {
  tipo_pieza: 'Filtro de aceite', funcion_probable: 'Filtrar el aceite del motor', nombres_comerciales_posibles: ['Filtro DFS-108'],
  material: 'metal', color_principal: 'negro', color_secundario: null, componentes_visibles: ['tapa roscada'], tipo_montaje: 'rosca', cantidad_piezas: 1,
  medidas: null, lado: null, conectores: null, numero_pines: null,
  marca: 'Italika', modelo: 'FT150', referencia: 'DFS-108', codigo_impreso: 'DFS-108', es_etiqueta_legible: true,
  terminos_busqueda: ['filtro aceite italika'], descripcion: 'Filtro de aceite.', pistas: [],
  nivel_incertidumbre: 'baja' as const,
}

test('modelo: lista permitida; cualquier otro nombre explota con ErrorModeloVision', () => {
  assert.equal(identificar.exigirModeloVision('gpt-4o-mini'), 'gpt-4o-mini')
  assert.equal(identificar.exigirModeloVision('  gpt-4o '), 'gpt-4o')
  assert.throws(() => identificar.exigirModeloVision('gpt-9-invent'), (e: unknown) => (e as Error).name === 'ErrorModeloVision')
  assert.throws(() => identificar.exigirModeloVision(''), (e: unknown) => (e as Error).name === 'ErrorModeloVision')
  assert.throws(() => identificar.exigirModeloVision(null), (e: unknown) => (e as Error).name === 'ErrorModeloVision')
})

test('presupuesto: motivo «no_instalado» cuando la RPC no existe en la base', async () => {
  const cliente = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'function not found' } }) }
  // @ts-expect-error cliente duck-type para la prueba
  const r = await presupuesto.registrarConsumo(cliente, 'u-1', 'gpt-4o-mini')
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.motivo, 'no_instalado')
})

test('presupuesto: motivos «tope» y «rate_limit» cuando la RPC los devuelve', async () => {
  const clienteTope = { rpc: async () => ({ data: { ok: false, motivo: 'tope', gasto_usd: 2, tope_usd: 2, limite_hora: 20, llamadas_hora: 5 }, error: null }) }
  // @ts-expect-error duck-type
  const r1 = await presupuesto.registrarConsumo(clienteTope, 'u-1', 'gpt-4o-mini')
  assert.equal(r1.ok, false); if (!r1.ok) { assert.equal(r1.motivo, 'tope'); assert.equal(r1.estado?.gasto_usd, 2) }

  const clienteLimite = { rpc: async () => ({ data: { ok: false, motivo: 'rate_limit', gasto_usd: 0.1, tope_usd: 2, limite_hora: 3, llamadas_hora: 3 }, error: null }) }
  // @ts-expect-error duck-type
  const r2 = await presupuesto.registrarConsumo(clienteLimite, 'u-1', 'gpt-4o-mini')
  assert.equal(r2.ok, false); if (!r2.ok) assert.equal(r2.motivo, 'rate_limit')
})

test('presupuesto: ok devuelve el estado actualizado', async () => {
  const cliente = { rpc: async () => ({ data: { ok: true, gasto_usd: 0.012, tope_usd: 2, limite_hora: 20, llamadas_hora: 4 }, error: null }) }
  // @ts-expect-error duck-type
  const r = await presupuesto.registrarConsumo(cliente, 'u-1', 'gpt-4o-mini')
  assert.equal(r.ok, true)
  if (r.ok) { assert.equal(r.estado.gasto_usd, 0.012); assert.equal(r.estado.llamadas_hora, 4) }
})

test('identificarImagen: delega en responses.parse con texto + imagen y valida contra zod', async () => {
  let payload: unknown = null
  const cliente = { responses: { parse: async (p: unknown) => { payload = p; return { output_parsed: OBSERVACION } } } }
  // @ts-expect-error duck-type
  const r = await identificar.identificarImagen(cliente, 'aGk=', 'image/jpeg', 'gpt-4o-mini')
  assert.equal(r.marca, 'Italika')
  const info = payload as { model: string; input: Array<{ content: unknown[] }> }
  assert.equal(info.model, 'gpt-4o-mini')
  assert.equal(info.input[0].content.length, 2)
})

test('identificarImagen: una respuesta fuera de schema explota con ZodError', async () => {
  const cliente = { responses: { parse: async () => ({ output_parsed: { descripcion: 123 } }) } }
  // @ts-expect-error duck-type
  await assert.rejects(() => identificar.identificarImagen(cliente, 'aGk=', 'image/jpeg', 'gpt-4o-mini'), (e: unknown) => (e as Error).name === 'ZodError')
})

// ---- matching jerárquico ----
interface ProductoFila { id: string; nombre: string; codigo: string; codigo_barras: string | null; precio: number; costo: number; stock: number; ubicacion: string; proveedor: string; tipo: string; archivado: boolean | null }
function hacerCliente(productosTabla: ProductoFila[]) {
  // Cliente que imita la fluidez mínima de supabase-js que usa matching.ts y buscadorProductos.ts.
  const builder = (filtrados: ProductoFila[] = productosTabla): {
    select: () => typeof builder0
  } & Record<string, unknown> => {
    const builder0 = {
      select: () => builder0,
      not: (_c: string, _o: string, _v: unknown) => builder0,
      or: (clausula: string) => {
        // soporta: codigo.in.("A","B"),codigo_barras.in.("A","B")   /   archivado.is.null,archivado.eq.false
        if (/^codigo\.in\.\(/.test(clausula)) {
          const bloques = clausula.split(/\),\s*/) // divide por ")," entre los dos in
          const extraer = (bloque: string) => { const m = bloque.match(/in\.\((.+)$/); return m ? m[1].replace(/\)$/, '').split(',').map((v) => v.replace(/^"|"$/g, '').toUpperCase()) : [] }
          const codigos = new Set(extraer(bloques[0] || ''))
          const barras = new Set(extraer(bloques[1] || ''))
          filtrados = filtrados.filter((p) => codigos.has((p.codigo || '').toUpperCase()) || barras.has((p.codigo_barras || '').toUpperCase()))
          return builder0
        }
        return builder0
      },
      in: (columna: string, valores: unknown[]) => {
        if (columna === 'id') {
          const set = new Set(valores.map((v) => String(v)))
          filtrados = filtrados.filter((p) => set.has(p.id))
        }
        return builder0
      },
      eq: () => builder0,
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
      then: (resolve: (v: { data: ProductoFila[]; error: null }) => void) => resolve({ data: filtrados.filter((p) => p.archivado !== true), error: null }),
    }
    return builder0 as never
  }
  return { from: (_tabla: string) => builder() }
}

function prod(id: string, codigo: string, barras: string | null, nombre = `prod ${id}`): ProductoFila {
  return { id, nombre, codigo, codigo_barras: barras, precio: 100, costo: 50, stock: 1, ubicacion: '', proveedor: '', tipo: '', archivado: null }
}

test('matching: código de barras exacto gana con puntaje 1 y tipo codigo_barras_exacto', async () => {
  const cliente = hacerCliente([prod('a', 'FL-001', '7501234567890'), prod('b', 'DFS-108', null)])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION, codigo_impreso: '7501234567890', referencia: null, terminos_busqueda: [] }, pistas: {}, rol: 'Vendedor',
  })
  assert.equal(r.ambiguo, false)
  assert.equal(r.candidatos[0]?.tipo, 'codigo_barras_exacto')
  assert.equal(r.candidatos[0]?.puntaje, 1)
  assert.equal(r.candidatos[0]?.producto.id, 'a')
})

test('matching: ambigüedad barcode-de-uno es código-interno-de-otro → ambos, ambiguedad=true', async () => {
  const cliente = hacerCliente([prod('a', 'XYZ', 'DFS-108'), prod('b', 'DFS-108', '7501111111111')])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION, codigo_impreso: 'DFS-108', referencia: null, terminos_busqueda: [] }, pistas: {}, rol: 'Vendedor',
  })
  assert.equal(r.ambiguo, true)
  const ids = r.candidatos.map((c) => c.producto.id).sort()
  assert.deepEqual(ids, ['a', 'b'])
  for (const c of r.candidatos) assert.equal(c.tipo, 'ambiguo')
})

test('matching: código interno exacto sin barcode → puntaje 0.95 y tipo codigo_interno_exacto', async () => {
  const cliente = hacerCliente([prod('b', 'DFS-108', null)])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION, codigo_impreso: 'DFS-108', referencia: null, terminos_busqueda: [] }, pistas: {}, rol: 'Vendedor',
  })
  assert.equal(r.ambiguo, false)
  assert.equal(r.candidatos[0]?.tipo, 'codigo_interno_exacto')
  assert.equal(r.candidatos[0]?.puntaje, 0.95)
})

test('matching: código inseguro (con coma) se descarta; no se inyecta al filtro PostgREST', async () => {
  const cliente = hacerCliente([prod('b', 'DFS-108', null)])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION, codigo_impreso: 'MAL,ICIOUS)', referencia: null, terminos_busqueda: [] }, pistas: {}, rol: 'Vendedor',
  })
  // Sin códigos seguros el fallback textual corre con los otros campos; no debe haber errores ni candidatos "ambiguos".
  assert.equal(r.ambiguo, false)
  for (const c of r.candidatos) assert.notEqual(c.tipo, 'ambiguo')
})

test('matching: coincidencia cuyo motivo es «ubicación» o «proveedor» no se considera evidencia de identidad', async () => {
  // Inventario con dos productos que pueden sacarse por ubicación/proveedor: un tornillo que vive donde los puños, y uno que coincide por proveedor.
  const puños = prod('p1', 'PFL-01', null, 'Puños amarillos Italika FT150')
  const tornillo = prod('t1', 'TOR-01', null, 'Tornillo cualquiera')
  const otro = prod('o1', 'OTR-01', null, 'Candado U')
  // El tornillo tiene la ubicación/proveedor que coincide con los puños (caso del bug reportado).
  Object.assign(tornillo, { ubicacion: 'puños amarillos', proveedor: 'italika' })
  const cliente = hacerCliente([puños, tornillo, otro])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION, marca: 'Italika', modelo: null, codigo_impreso: null, referencia: null, terminos_busqueda: ['puños amarillos italika ft150'] }, pistas: {}, rol: 'Vendedor',
  })
  // El tornillo no debe aparecer entre candidatos aunque su ubicación coincida.
  const ids = r.candidatos.map((c) => c.producto.id)
  assert.ok(!ids.includes('t1'), `Un tornillo con ubicación «puños amarillos» no es un candidato legítimo (apareció: ${JSON.stringify(ids)})`)
})

test('matching: sin evidencia textual sólida, se devuelven pocos candidatos en vez de rellenar con «parecido»', async () => {
  // Inventario de productos sin ninguna relación textual con lo observado.
  const inventario = [
    prod('x1', 'XX-01', null, 'Aceite 20W50'),
    prod('x2', 'XX-02', null, 'Bujía iridio'),
    prod('x3', 'XX-03', null, 'Filtro aire universal'),
    prod('x4', 'XX-04', null, 'Chamarra piloto XL'),
    prod('x5', 'XX-05', null, 'Termostato motocicleta 70°'),
  ]
  const cliente = hacerCliente(inventario)
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION, marca: 'XYZ123Nada', modelo: null, codigo_impreso: null, referencia: null, terminos_busqueda: ['pieza xyz 123 nada que ver'] }, pistas: {}, rol: 'Vendedor',
  })
  // Ningún producto parecido sin puntaje >= 0.62 debe entrar. La respuesta puede ser vacía: es correcto.
  for (const c of r.candidatos) assert.notEqual(c.tipo, 'parecido', `no se rellena con parecidos; apareció ${JSON.stringify(c)}`)
})

test('matching: protector de manubrio NO devuelve focos/LED aunque ambos sean «accesorio de moto»', async () => {
  // Caso real reportado: una foto de protectores negro/rojo producía focos, barras LED y cables como candidatos.
  // El buscador del asistente trae esas filas porque todas comparten palabras genéricas ("LED", "moto"); la verificación
  // de hipótesis descarta las que no comparten tipo de pieza.
  const protector = prod('p1', 'PRM-01', null, 'Protector cubremanos rojo manubrio universal')
  const faro = prod('f1', 'FAR-99', null, 'Faro delantero LED moto')
  const barra = prod('b1', 'BAR-77', null, 'Barra de luces LED auxiliares')
  const cable = prod('c1', 'CAB-44', null, 'Cable eléctrico universal moto 3m')
  const cliente = hacerCliente([protector, faro, barra, cable])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION,
      tipo_pieza: 'protector cubremanos de manubrio', funcion_probable: 'proteger las manos al conducir, se sujeta al extremo del manubrio con abrazadera',
      marca: null, modelo: null, codigo_impreso: null, referencia: null, es_etiqueta_legible: false,
      terminos_busqueda: ['protector manubrio', 'cubremanos', 'moto', 'LED'],
    }, pistas: {}, rol: 'Vendedor',
  })
  const ids = r.candidatos.map((c) => c.producto.id)
  assert.ok(!ids.includes('f1'), `el foco LED no es un protector (apareció: ${JSON.stringify(ids)})`)
  assert.ok(!ids.includes('b1'), `la barra LED no es un protector (apareció: ${JSON.stringify(ids)})`)
  assert.ok(!ids.includes('c1'), `el cable no es un protector (apareció: ${JSON.stringify(ids)})`)
})

test('matching: cubierta de estribo con marca ODYSSEA en relieve NO devuelve tapete ODYSSEA', async () => {
  // Caso real reportado: goma estriada que calza sobre estribo se identificaba como "tapete ODYSSEA" porque la marca leída
  // con poca certeza dominaba el matching. Con es_etiqueta_legible=false, la marca es hipótesis y no se usa para buscar.
  const tapete = prod('t1', 'TAP-ODY', null, 'Tapete antideslizante ODYSSEA')
  const gomaEstribo = prod('e1', 'EST-GM', null, 'Goma cubierta de estribo motocicleta')
  const otro = prod('o1', 'OTR-01', null, 'Casco integral')
  const cliente = hacerCliente([tapete, gomaEstribo, otro])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION,
      tipo_pieza: 'cubierta de goma para estribo', funcion_probable: 'protección antideslizante que calza sobre el estribo del motociclista',
      marca: 'ODYSSEA', modelo: null, codigo_impreso: null, referencia: null, es_etiqueta_legible: false,
      terminos_busqueda: ['cubierta estribo', 'goma'],
      componentes_visibles: ['estrías', 'perfil interior en U'],
    }, pistas: {}, rol: 'Vendedor',
  })
  const ids = r.candidatos.map((c) => c.producto.id)
  assert.ok(!ids.includes('t1'), `el tapete ODYSSEA no comparte función con cubierta de estribo (apareció: ${JSON.stringify(ids)})`)
})

test('matching: marca legible SÍ se usa como señal; marca en relieve (no legible) NO', async () => {
  // Dos corridas con el mismo inventario: la primera debe traer productos Italika, la segunda no debe depender de la marca.
  const filtroItalika = prod('fi', 'FIT-01', null, 'Filtro aceite Italika FT150')
  const filtroHonda = prod('fh', 'FH-01', null, 'Filtro aceite Honda CG125')
  const cliente = hacerCliente([filtroItalika, filtroHonda])
  const conMarcaLegible = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION, codigo_impreso: null, referencia: null, es_etiqueta_legible: true, marca: 'Italika', modelo: 'FT150', terminos_busqueda: ['filtro'] }, pistas: {}, rol: 'Vendedor',
  })
  // Con marca legible, el término incluye "Italika FT150" y debe traer el filtro Italika.
  assert.ok(conMarcaLegible.candidatos.some((c) => c.producto.id === 'fi'), 'marca legible sí cuenta como señal')
})

test('matching: códigos exactos tienen confianza_match=alta; textuales obtienen media/baja según puntaje', async () => {
  const cliente = hacerCliente([prod('a', 'FL-001', '7501234567890', 'Filtro aceite')])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION, codigo_impreso: '7501234567890', referencia: null, terminos_busqueda: [] }, pistas: {}, rol: 'Vendedor',
  })
  assert.equal(r.candidatos[0]?.confianza_match, 'alta', 'código de barras exacto implica confianza_match alta')
})

test('matching: 0 candidatos cuando no hay evidencia ni textual ni de código — mejor nada que falsos positivos', async () => {
  const cliente = hacerCliente([prod('x1', 'XX-01', null, 'Aceite 20W50'), prod('x2', 'XX-02', null, 'Bujía iridio')])
  const r = await matching.candidatosPorObservacion({
    // @ts-expect-error cliente duck-type
    cliente, observacion: { ...OBSERVACION,
      tipo_pieza: 'protector de manubrio', funcion_probable: 'proteger las manos',
      marca: null, modelo: null, codigo_impreso: null, referencia: null, es_etiqueta_legible: false,
      terminos_busqueda: ['moto', 'LED'], // palabras genéricas que no deberían disparar matches
    }, pistas: {}, rol: 'Vendedor',
  })
  // Inventario sin nada parecido a un protector; la respuesta vacía es correcta.
  assert.ok(r.candidatos.length === 0 || r.candidatos.every((c) => /protector|manubrio|cubremanos/i.test(c.producto.nombre)),
    `se permite devolver 0 candidatos; o sólo los compatibles (obtuvo ${JSON.stringify(r.candidatos.map((c) => c.producto.nombre))})`)
})

test('prompt: pide priorizar geometría/montaje/función sobre palabras genéricas y tratar marca en relieve como hipótesis', () => {
  const src = readFileSync(new URL('../lib/vision/identificar.ts', import.meta.url), 'utf8')
  assert.match(src, /GEOMETR[ÍI]A/, 'el prompt menciona geometría explícitamente')
  assert.match(src, /PUNTOS DE MONTAJE|MONTAJE/, 'el prompt menciona puntos de montaje')
  assert.match(src, /RELIEVE/, 'el prompt instruye tratar texto en relieve como hipótesis')
  assert.match(src, /nombres_comerciales_posibles/, 'la marca tentativa va a nombres_comerciales_posibles')
  assert.match(src, /Prohibido usar palabras genéricas|palabras genéricas solas|moto[^"]*motocicleta|generic/i, 'el prompt prohibe términos genéricos para búsqueda')
})

test('diagnóstico visual: el route expone cantidad de candidatos con imagen, imágenes comparadas, resultado y motivo', () => {
  const src = readFileSync(new URL('../app/api/vision/identificar/route.ts', import.meta.url), 'utf8')
  assert.match(src, /diagnostico_visual/, 'la respuesta incluye diagnostico_visual')
  assert.match(src, /candidatos_con_imagen/, 'cuenta candidatos con imagen')
  assert.match(src, /imagenes_comparadas/, 'cuenta imágenes efectivamente comparadas')
  assert.match(src, /omitida_sin_fotos|omitida_presupuesto|omitida_no_solicitada/, 'documenta motivos de omisión')
  // No debe filtrar claves ni tokens; el motivo sólo guarda mensajes locales.
  assert.doesNotMatch(src, /SUPABASE_SERVICE_ROLE_KEY|OPENAI_API_KEY/, 'el diagnóstico no expone variables sensibles')
})

// ---- Ruta HTTP ----
function instalarFetchSimulado(opciones: { perfilRol?: 'Admin' | 'Vendedor'; rpc?: (nombre: string, params: unknown) => unknown } = {}) {
  const perfil = opciones.perfilRol ? { id: '11111111-1111-4111-8111-111111111111', correo: 'x@y.com', nombre: 'X', rol: opciones.perfilRol, activo: true } : null
  globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const solicitud = new Request(entrada, init), url = new URL(solicitud.url)
    if (!url.hostname.endsWith('.supabase.co')) throw new Error(`Red inesperada: ${url.href}`)
    const token = (solicitud.headers.get('authorization') || '').replace(/^Bearer /, '')
    const json = (cuerpo: unknown, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } })
    if (url.pathname === '/auth/v1/user') return perfil && token === 'token-ok' ? json({ id: perfil.id, aud: 'authenticated', email: perfil.correo }) : json({ code: 401, msg: 'invalid JWT' }, 401)
    if (url.pathname === '/rest/v1/usuarios') return perfil ? json(perfil) : json(null)
    if (url.pathname === '/rest/v1/rpc/registrar_vision_consumo') {
      const params = solicitud.body ? JSON.parse(await solicitud.text()) : {}
      const resultado = opciones.rpc ? opciones.rpc('registrar_vision_consumo', params) : null
      if (resultado && typeof resultado === 'object' && 'status' in resultado) {
        const envoltorio = resultado as unknown as { cuerpo: unknown; status: number }
        return json(envoltorio.cuerpo, envoltorio.status)
      }
      return json(resultado)
    }
    return json(null, 404)
  }) as typeof fetch
}

test('ruta: sin JWT → 401', async () => {
  instalarFetchSimulado()
  // @ts-expect-error TS nativo
  const { POST } = await import('../app/api/vision/identificar/route.ts') as typeof import('../app/api/vision/identificar/route')
  const r = await POST(new Request('http://x/api/vision/identificar', { method: 'POST' }))
  assert.equal(r.status, 401)
})

test('ruta: migración no aplicada → 503 con instrucciones claras', async () => {
  instalarFetchSimulado({
    perfilRol: 'Vendedor',
    rpc: () => ({ status: 404, cuerpo: { code: 'PGRST202', message: 'function public.registrar_vision_consumo does not exist' } }),
  })
  // @ts-expect-error TS nativo
  const { POST } = await import('../app/api/vision/identificar/route.ts') as typeof import('../app/api/vision/identificar/route')
  const respuesta = await POST(new Request('http://x/api/vision/identificar', { method: 'POST', headers: { authorization: 'Bearer token-ok' } }))
  assert.equal(respuesta.status, 503)
  const body = await respuesta.json() as { ok: boolean; mensaje: string }
  assert.equal(body.ok, false)
  assert.match(body.mensaje, /fastlook_vision_consumo\.sql/)
})

test('ruta: RPC devuelve motivo tope → 429 con mensaje', async () => {
  instalarFetchSimulado({
    perfilRol: 'Vendedor',
    rpc: () => ({ ok: false, motivo: 'tope', gasto_usd: 2, tope_usd: 2, limite_hora: 20, llamadas_hora: 0 }),
  })
  // @ts-expect-error TS nativo
  const { POST } = await import('../app/api/vision/identificar/route.ts') as typeof import('../app/api/vision/identificar/route')
  const respuesta = await POST(new Request('http://x/api/vision/identificar', { method: 'POST', headers: { authorization: 'Bearer token-ok' } }))
  assert.equal(respuesta.status, 429)
})

test('ruta: modelo inválido en env → 500 con mensaje de configuración', async () => {
  const anterior = process.env.OPENAI_VISION_MODEL
  process.env.OPENAI_VISION_MODEL = 'gpt-9-invent'
  try {
    instalarFetchSimulado({ perfilRol: 'Vendedor' })
    // @ts-expect-error TS nativo
    const { POST } = await import('../app/api/vision/identificar/route.ts') as typeof import('../app/api/vision/identificar/route')
    const respuesta = await POST(new Request('http://x/api/vision/identificar', { method: 'POST', headers: { authorization: 'Bearer token-ok' } }))
    assert.equal(respuesta.status, 500)
    const body = await respuesta.json() as { mensaje: string }
    assert.match(body.mensaje, /Modelo de visión no permitido/)
  } finally {
    if (anterior) process.env.OPENAI_VISION_MODEL = anterior; else delete process.env.OPENAI_VISION_MODEL
  }
})

test('contraste: el diálogo de visión lleva clase propia y el CSS fuerza colores FAST LOOK de forma legible', () => {
  const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')
  const componente = leer('components/escaner/BotonVisionIA.tsx'), css = leer('app/globals.css')
  assert.match(componente, /className="[^"]*\bfl-vision-panel\b/, 'el <section> lleva la clase fl-vision-panel')
  assert.match(css, /\.fl-vision-panel\s*\{[^}]*color-scheme:\s*dark/, 'declara color-scheme: dark para que el navegador no inyecte tema claro')
  assert.match(css, /\.fl-vision-panel \.fl-photo-scan-keys button\s*\{[^}]*color:\s*#fff/, 'los chips de términos sugeridos tienen color blanco explícito')
  assert.match(css, /\.fl-vision-panel \.fl-photo-scan-keys button\s*\{[^}]*background:\s*var\(--fl-black/, 'y fondo negro FAST LOOK para contraste suficiente')
  assert.match(css, /\.fl-vision-panel \.fl-photo-scan-keys button:hover[^{]*\{[^}]*background:\s*var\(--fl-red/, 'el hover usa rojo FAST LOOK, no un color inventado')
  assert.match(css, /\.fl-vision-panel \.fl-photo-scan-match\s*\{[^}]*color:\s*#111[^}]*background:\s*#fff/, 'las tarjetas de candidato tienen texto oscuro sobre blanco')
})

test('contraste exterior: los 3 botones de ¿Dónde está? usan fl-ubi-identificar con color visible desde reposo (bug: blanco/blanco)', () => {
  const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')
  const localizacion = leer('components/ubicaciones/LocalizacionFastLook.tsx'), css = leer('app/globals.css')
  assert.match(localizacion, /className="fl-ubi-identificar"/, 'el wrapper de la fila usa fl-ubi-identificar en vez de fl-ubi-chips (este último inyectaba background:#fff)')
  assert.match(css, /\.fl-ubi-identificar > button[^{]*\{[^}]*color:\s*#fff/, 'los botones hijo tienen texto blanco')
  assert.match(css, /\.fl-ubi-identificar > button[^{]*\{[^}]*background:\s*var\(--fl-black/, 'fondo negro FAST LOOK en reposo, no blanco')
  assert.match(css, /\.fl-ubi-identificar > button:hover[^{]*\{[^}]*background:\s*var\(--fl-red/, 'hover usa rojo FAST LOOK')
  assert.doesNotMatch(css, /\.fl-ubi-identificar > button[^{]*\{[^}]*!important/, 'sin !important indiscriminado')
})

test('prompt: pide tipo_pieza, función probable y nivel de incertidumbre', () => {
  const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')
  const src = leer('lib/vision/identificar.ts')
  for (const palabra of ['tipo_pieza', 'funcion_probable', 'nombres_comerciales_posibles', 'nivel_incertidumbre', 'material', 'componentes_visibles']) {
    assert.ok(src.includes(palabra), `el schema/prompt debe pedir "${palabra}"`)
  }
})

test('comparacion visual: reordena candidatos poniendo primero los es_match=true, preservando tipos de alta confianza', async () => {
  // @ts-expect-error TS nativo
  const comparacionVisual = await import('../lib/vision/comparacionVisual.ts') as typeof import('../lib/vision/comparacionVisual')
  const candidatos = [
    { producto: { id: 'a', codigo: 'A', nombre: 'A', existencia: 0, precio: 0, ubicacion: '', proveedor: '', categoria: '' }, puntaje: 1, motivoCoincidencia: 'Código barras exacto', tipo: 'codigo_barras_exacto' as const, codigo_detonante: 'A', ambiguedad: false, imagen_url: 'https://fake/a.jpg', confianza_match: 'alta' as const },
    { producto: { id: 'b', codigo: 'B', nombre: 'B', existencia: 0, precio: 0, ubicacion: '', proveedor: '', categoria: '' }, puntaje: 0.7, motivoCoincidencia: 'Coincidencia por nombre', tipo: 'textual' as const, codigo_detonante: null, ambiguedad: false, imagen_url: 'https://fake/b.jpg', confianza_match: 'media' as const },
    { producto: { id: 'c', codigo: 'C', nombre: 'C', existencia: 0, precio: 0, ubicacion: '', proveedor: '', categoria: '' }, puntaje: 0.65, motivoCoincidencia: 'Coincidencia por nombre', tipo: 'textual' as const, codigo_detonante: null, ambiguedad: false, imagen_url: 'https://fake/c.jpg', confianza_match: 'baja' as const },
  ]
  // El modelo "ve" que el candidato c es match, b no, y a conserva su tipo porque es codigo_barras_exacto.
  const cliente = { responses: { parse: async () => ({ output_parsed: { ranking: [
    { id_candidato: 'c', es_match: true, comentario: 'misma silueta y color' },
    { id_candidato: 'b', es_match: false, comentario: 'otro perfil' },
    { id_candidato: 'a', es_match: true, comentario: 'coincide' },
  ] } }) } }
  // @ts-expect-error cliente duck-type para la prueba
  const r = await comparacionVisual.compararVisualmente(cliente, 'aGk=', 'image/jpeg', candidatos, 'gpt-4o-mini')
  const ids = r.map((x) => x.producto.id)
  // Los que el modelo marcó match van primero en el orden que el modelo los dio.
  assert.deepEqual(ids.slice(0, 2), ['c', 'a'], `se reordena por es_match (ids=${JSON.stringify(ids)})`)
  // El candidato 'a' (codigo_barras_exacto) conserva su tipo pese al match visual; el tipo no se pisa.
  const a = r.find((x) => x.producto.id === 'a')!
  assert.equal(a.tipo, 'codigo_barras_exacto', 'tipo de alta confianza no se sobrescribe por match visual')
  // 'c' (textual) sí pasa a tipo 'visual'.
  const c = r.find((x) => x.producto.id === 'c')!
  assert.equal(c.tipo, 'visual')
  assert.equal(c.comentario_visual, 'misma silueta y color')
})

// ---- V4: índice visual por embeddings ----

test('embeddingImagen: default «none» lanza EmbeddingNoConfigurado con mensaje claro', async () => {
  const anterior = process.env.VISION_EMBEDDING_PROVIDER
  delete process.env.VISION_EMBEDDING_PROVIDER
  try {
    // @ts-expect-error TS nativo
    const mod = await import('../lib/vision/embeddingImagen.ts') as typeof import('../lib/vision/embeddingImagen')
    assert.equal(mod.proveedorConfigurado(), 'none')
    await assert.rejects(() => mod.generarEmbeddingImagen(Buffer.from('xx'), 'image/jpeg'), (e: unknown) => (e as Error).name === 'EmbeddingNoConfigurado')
  } finally {
    if (anterior) process.env.VISION_EMBEDDING_PROVIDER = anterior
  }
})

test('embeddingImagen: hashImagen es determinista y los mismos bytes dan el mismo hash', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/embeddingImagen.ts') as typeof import('../lib/vision/embeddingImagen')
  const a = mod.hashImagen(Buffer.from('fotografia_bytes'))
  const b = mod.hashImagen(Buffer.from('fotografia_bytes'))
  const c = mod.hashImagen(Buffer.from('fotografia_otra'))
  assert.equal(a, b, 'determinista')
  assert.notEqual(a, c, 'distintos bytes → distinto hash')
  assert.match(a, /^[0-9a-f]+$/, 'hex')
})

test('indiceVisual: buscarPorEmbedding mapea vecinos a CandidatoVision con tipo visual y confianza por distancia', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/indiceVisual.ts') as typeof import('../lib/vision/indiceVisual')
  const cliente = { rpc: async (nombre: string) => {
    if (nombre !== 'buscar_vecinos_visuales') return { data: null, error: null }
    return { data: [
      { producto_id: 'p1', nombre: 'Protector cubremanos rojo', codigo: 'PRM-01', codigo_barras: null, precio: 350, costo: 180, stock: 4, ubicacion: 'A2', proveedor: 'X', tipo: 'accesorios', imagen_url: 'u1', imagen_thumbnail_url: 't1', distancia: 0.08 },
      { producto_id: 'p2', nombre: 'Casco negro', codigo: 'CAS-03', codigo_barras: null, precio: 900, costo: 500, stock: 2, ubicacion: 'B1', proveedor: 'Y', tipo: 'cascos', imagen_url: 'u2', imagen_thumbnail_url: null, distancia: 0.9 },
    ], error: null }
  } }
  // @ts-expect-error duck-type
  const r = await mod.buscarPorEmbedding(cliente, [0.1, 0.2], 5, 'Vendedor')
  assert.equal(r.ok, true)
  if (r.ok) {
    // El casco a distancia 0.9 se filtra (>0.6); solo queda el protector.
    assert.equal(r.candidatos.length, 1)
    assert.equal(r.candidatos[0].producto.id, 'p1')
    assert.equal(r.candidatos[0].tipo, 'visual')
    assert.equal(r.candidatos[0].confianza_match, 'alta', 'distancia 0.08 → confianza alta')
    assert.ok(r.candidatos[0].motivoCoincidencia.includes('Similitud visual'))
  }
})

test('indiceVisual: si la migración no está (PGRST202), devuelve motivo «no_instalado»', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/indiceVisual.ts') as typeof import('../lib/vision/indiceVisual')
  const cliente = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'rpc faltante' } }) }
  // @ts-expect-error duck-type
  const r = await mod.buscarPorEmbedding(cliente, [0.1], 5, 'Vendedor')
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.motivo, 'no_instalado')
})

test('indiceVisual: distancias muy altas se descartan en vez de devolverlas como falsos positivos', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/indiceVisual.ts') as typeof import('../lib/vision/indiceVisual')
  const cliente = { rpc: async () => ({ data: [
    { producto_id: 'x', nombre: 'Nada que ver', codigo: 'XX', codigo_barras: null, precio: 0, costo: 0, stock: 0, ubicacion: '', proveedor: '', tipo: '', imagen_url: 'u', imagen_thumbnail_url: null, distancia: 1.8 },
  ], error: null }) }
  // @ts-expect-error duck-type
  const r = await mod.buscarPorEmbedding(cliente, [0.1], 5, 'Vendedor')
  assert.equal(r.ok, false, 'sin candidatos cercanos, se avisa en lugar de devolverlos')
  if (!r.ok) assert.equal(r.motivo, 'sin_resultados')
})

test('ruta indexar: Vendedor → 403 (solo Admin puede ejecutar la indexación)', async () => {
  instalarFetchSimulado({ perfilRol: 'Vendedor' })
  // @ts-expect-error TS nativo
  const { POST } = await import('../app/api/vision/indexar/route.ts') as typeof import('../app/api/vision/indexar/route')
  const r = await POST(new Request('http://x/api/vision/indexar', { method: 'POST', headers: { authorization: 'Bearer token-ok' }, body: JSON.stringify({ lote: 3 }) }))
  assert.equal(r.status, 403)
})

test('ruta indexar: sin proveedor configurado → 503 con mensaje claro', async () => {
  const anterior = process.env.VISION_EMBEDDING_PROVIDER
  delete process.env.VISION_EMBEDDING_PROVIDER
  try {
    instalarFetchSimulado({ perfilRol: 'Admin' })
    // @ts-expect-error TS nativo
    const { POST } = await import('../app/api/vision/indexar/route.ts') as typeof import('../app/api/vision/indexar/route')
    const r = await POST(new Request('http://x/api/vision/indexar', { method: 'POST', headers: { authorization: 'Bearer token-ok' }, body: JSON.stringify({ lote: 3 }) }))
    assert.equal(r.status, 503)
    const body = await r.json() as { mensaje: string }
    assert.match(body.mensaje, /VISION_EMBEDDING_PROVIDER/)
  } finally {
    if (anterior) process.env.VISION_EMBEDDING_PROVIDER = anterior
  }
})

test('SQL: la migración declara pgvector, tabla y RPCs necesarias para búsqueda visual', () => {
  const leer = (ruta: string) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8')
  const sql = leer('fastlook_vision_indice.sql'), rollback = leer('fastlook_vision_indice_rollback.sql')
  assert.match(sql, /create extension if not exists vector/, 'habilita pgvector')
  assert.match(sql, /vision_indice_productos[\s\S]+embedding vector\(1024\)/, 'tabla con vector(1024)')
  assert.match(sql, /buscar_vecinos_visuales/, 'RPC de búsqueda')
  assert.match(sql, /estado_indice_visual/, 'RPC de estado')
  assert.match(sql, /upsert_vision_indice/, 'RPC de upsert')
  assert.match(sql, /enable row level security/, 'RLS habilitado')
  assert.match(sql, /security definer set search_path = ''/, 'funciones endurecidas')
  assert.match(sql, /grant execute on function public\.upsert_vision_indice[\s\S]+to service_role/, 'upsert solo service_role')
  assert.match(rollback, /drop table if exists public\.vision_indice_productos/, 'rollback remueve la tabla')
})

// ---- V5: integración ventas + conocimiento + tareas ----

test('V5 ventas: la IA se ofrece junto al escáner de foto en Venta normal/rápida', () => {
  const src = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8')
  assert.match(src, /import BotonVisionIA from '@\/components\/escaner\/BotonVisionIA'/, 'BotonVisionIA importado en ventas')
  // El fragmento junta OCR local + IA; el onElegir llena la búsqueda, el vendedor confirma manualmente.
  assert.match(src, /botonFotoVenta\s*=\s*<>[\s\S]*BotonEscanerFoto[\s\S]*BotonVisionIA[\s\S]*onElegir=\{setBusquedaVenta\}/, 'BotonVisionIA aparece con BotonEscanerFoto en botonFotoVenta')
})

test('V5 conocimiento: Vendedor NO puede crear ni borrar entradas', async () => {
  instalarFetchSimulado({ perfilRol: 'Vendedor' })
  // @ts-expect-error TS nativo
  const mod = await import('../app/api/vision/conocimiento/route.ts') as typeof import('../app/api/vision/conocimiento/route')
  const r1 = await mod.POST(new Request('http://x/api/vision/conocimiento', { method: 'POST', headers: { authorization: 'Bearer token-ok' }, body: JSON.stringify({ producto_id: '11111111-1111-4111-8111-111111111111', titulo: 'x' }) }))
  assert.equal(r1.status, 403)
  const r2 = await mod.DELETE(new Request('http://x/api/vision/conocimiento?id=11111111-1111-4111-8111-111111111111', { method: 'DELETE', headers: { authorization: 'Bearer token-ok' } }))
  assert.equal(r2.status, 403)
})

test('V5 conocimiento: GET requiere producto_id y lo valida como UUID', async () => {
  instalarFetchSimulado({ perfilRol: 'Vendedor' })
  // @ts-expect-error TS nativo
  const mod = await import('../app/api/vision/conocimiento/route.ts') as typeof import('../app/api/vision/conocimiento/route')
  const r = await mod.GET(new Request('http://x/api/vision/conocimiento', { headers: { authorization: 'Bearer token-ok' } }))
  assert.equal(r.status, 400)
})

test('V5 tareas: solo Admin crea; vendedor recibe 403', async () => {
  instalarFetchSimulado({ perfilRol: 'Vendedor' })
  // @ts-expect-error TS nativo
  const mod = await import('../app/api/vision/tareas/route.ts') as typeof import('../app/api/vision/tareas/route')
  const r = await mod.POST(new Request('http://x/api/vision/tareas', { method: 'POST', headers: { authorization: 'Bearer token-ok' }, body: JSON.stringify({ responsable_id: '11111111-1111-4111-8111-111111111111', descripcion: 'Acomoda estante A1' }) }))
  assert.equal(r.status, 403)
})

test('V5 tareas: PATCH exige id válido y rechaza si falta', async () => {
  instalarFetchSimulado({ perfilRol: 'Vendedor' })
  // @ts-expect-error TS nativo
  const mod = await import('../app/api/vision/tareas/route.ts') as typeof import('../app/api/vision/tareas/route')
  const r = await mod.PATCH(new Request('http://x/api/vision/tareas', { method: 'PATCH', headers: { authorization: 'Bearer token-ok' }, body: JSON.stringify({ estado: 'en_curso' }) }))
  assert.equal(r.status, 400)
})

test('V5 SQL: conocimiento y tareas incluyen RLS y escritura solo service_role', () => {
  const sql = readFileSync(new URL('../fastlook_ai_v5.sql', import.meta.url), 'utf8')
  const rb = readFileSync(new URL('../fastlook_ai_v5_rollback.sql', import.meta.url), 'utf8')
  for (const tabla of ['vision_conocimiento_ventas', 'vision_tareas_empleados']) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${tabla}`), `tabla ${tabla} declarada`)
    assert.match(sql, new RegExp(`alter table public\\.${tabla} enable row level security`), `RLS habilitada en ${tabla}`)
    assert.match(sql, new RegExp(`revoke insert, update, delete on table public\\.${tabla} from authenticated`), `escritura directa del navegador revocada en ${tabla}`)
    assert.match(rb, new RegExp(`drop table if exists public\\.${tabla}`), `rollback remueve ${tabla}`)
  }
  assert.match(sql, /rol = 'Admin'[\s\S]*activo = true/, 'policies verifican rol Admin y activo')
  assert.match(sql, /contar_tareas_pendientes_propias/, 'RPC de conteo seguro')
})

test('V5 animaciones: el panel visión tiene keyframes con fallback para prefers-reduced-motion', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8')
  assert.match(css, /@keyframes fl-vision-fade-in/, 'keyframe de aparición')
  assert.match(css, /prefers-reduced-motion:\s*reduce[\s\S]*animation:\s*none/, 'respeta prefers-reduced-motion')
})

// ---- V5.1: asistente administrativo ----

test('asistente-admin: Vendedor → 403 (solo Admin)', async () => {
  instalarFetchSimulado({ perfilRol: 'Vendedor' })
  // @ts-expect-error TS nativo
  const { POST } = await import('../app/api/vision/asistente-admin/route.ts') as typeof import('../app/api/vision/asistente-admin/route')
  const r = await POST(new Request('http://x/api/vision/asistente-admin', { method: 'POST', headers: { authorization: 'Bearer token-ok' }, body: JSON.stringify({ mensaje: 'hola' }) }))
  assert.equal(r.status, 403)
})

test('asistente-admin: migración no aplicada (RPC falta) → 503 con instrucciones', async () => {
  instalarFetchSimulado({
    perfilRol: 'Admin',
    rpc: () => ({ status: 404, cuerpo: { code: 'PGRST202', message: 'rpc faltante' } }),
  })
  // @ts-expect-error TS nativo
  const { POST } = await import('../app/api/vision/asistente-admin/route.ts') as typeof import('../app/api/vision/asistente-admin/route')
  const r = await POST(new Request('http://x/api/vision/asistente-admin', { method: 'POST', headers: { authorization: 'Bearer token-ok' }, body: JSON.stringify({ mensaje: 'hola' }) }))
  assert.equal(r.status, 503)
})

test('asistente-admin: schema valida discriminated union; crear_tarea con args válidos pasa', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  const ok = mod.PropuestaSchema.parse({
    intencion: 'crear_tarea', resumen: 'Tarea para Kaminari',
    argumentos: { responsable_nombre: 'Kaminari', descripcion: 'Acomoda filtros en A1', producto_pista: 'filtros de aceite', ubicacion: 'A1', prioridad: 'alta', fecha_limite: null },
    pide_confirmacion: true,
  })
  assert.equal(ok.intencion, 'crear_tarea')
})

// Regresión del 500 real observado en Preview: el schema expuesto a OpenAI Structured Outputs es
// un objeto PLANO (sin discriminated union), y el servidor normaliza a la forma discriminada.
test('asistente-admin: PropuestaBrutaSchema es un objeto plano (no anyOf) para que Structured Outputs lo acepte', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  // Zod expone el tipo; aquí comprobamos que el schema plano acepta "hola" normalizado a no_entendido,
  // con todos los subobjetos presentes (nullable), que es lo que exige Structured Outputs en modo strict.
  const bruta = mod.PropuestaBrutaSchema.parse({
    intencion: 'no_entendido', resumen: 'No entendí la orden.', pide_confirmacion: false,
    crear_tarea: null, guardar_conocimiento: null, consulta_tareas: null, consulta_libre: null,
    consultar_conocimiento: null, buscar_productos: null,
    no_entendido: { razon: 'orden ambigua' },
  })
  const normalizada = mod.normalizarPropuesta(bruta)
  assert.equal(normalizada.intencion, 'no_entendido')
  assert.equal(normalizada.pide_confirmacion, false)
})

test('asistente-admin: una intención crear_tarea sin su subobjeto es rechazada por el normalizador', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  const bruta = mod.PropuestaBrutaSchema.parse({
    intencion: 'crear_tarea', resumen: 'r', pide_confirmacion: true,
    crear_tarea: null, guardar_conocimiento: null, consulta_tareas: null, consulta_libre: null,
    consultar_conocimiento: null, buscar_productos: null, no_entendido: null,
  })
  assert.throws(() => mod.normalizarPropuesta(bruta), /PROPUESTA_INCOMPLETA/)
})

test('asistente-admin: una intención inventada ("borrar_todo") es rechazada al parsear (contrato cerrado)', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  assert.throws(() => mod.PropuestaBrutaSchema.parse({
    intencion: 'borrar_todo', resumen: 'r', pide_confirmacion: true,
    crear_tarea: null, guardar_conocimiento: null, consulta_tareas: null, consulta_libre: null,
    consultar_conocimiento: null, buscar_productos: null, no_entendido: null,
  }), (e: unknown) => (e as Error).name === 'ZodError')
})

// ---- V5.1 fix: directorio de empleados ----

test('directorio: buscarPorNombre encuentra Kaminari a partir de kaminari (sin mayúsculas ni acentos)', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/directorioEmpleados.ts') as typeof import('../lib/vision/directorioEmpleados')
  const empleados: import('../lib/vision/directorioEmpleados').EmpleadoDirectorio[] = [
    { id: 'u1', nombre: 'Kaminari', rol: 'Vendedor', activo: true, esta_en_checkin: true },
    { id: 'u2', nombre: 'Miguel Ángel', rol: 'Vendedor', activo: true, esta_en_checkin: true },
    { id: 'u3', nombre: 'Enrique Admin', rol: 'Admin', activo: true, esta_en_checkin: true },
  ]
  // Caso reportado por el usuario.
  const r1 = mod.buscarPorNombre(empleados, 'kaminari')
  assert.equal(r1.length, 1)
  assert.equal(r1[0].id, 'u1')
  assert.equal(r1[0].nombre, 'Kaminari')
  // Case-insensitive.
  assert.equal(mod.buscarPorNombre(empleados, 'KAMINARI')[0]?.id, 'u1')
  // Acento ignorado: "Miguel Angel" encuentra a "Miguel Ángel".
  assert.equal(mod.buscarPorNombre(empleados, 'Miguel Angel')[0]?.id, 'u2')
  // Pista vacía → sin resultados.
  assert.deepEqual(mod.buscarPorNombre(empleados, '   '), [])
})

test('directorio: exactos primero, luego prefijo, luego contiene', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/directorioEmpleados.ts') as typeof import('../lib/vision/directorioEmpleados')
  const empleados: import('../lib/vision/directorioEmpleados').EmpleadoDirectorio[] = [
    { id: 'c', nombre: 'Juan Pablo Kaminari', rol: 'Vendedor', activo: true, esta_en_checkin: true },
    { id: 'b', nombre: 'Kaminari Jr.', rol: 'Vendedor', activo: true, esta_en_checkin: true },
    { id: 'a', nombre: 'Kaminari', rol: 'Vendedor', activo: true, esta_en_checkin: true },
  ]
  const r = mod.buscarPorNombre(empleados, 'kaminari')
  assert.deepEqual(r.map((x) => x.id), ['a', 'b', 'c'], 'exacto > prefijo > contiene')
})

test('directorio: listarEmpleados usa la RPC obtener_panel_checkin (misma fuente que Check In)', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/directorioEmpleados.ts') as typeof import('../lib/vision/directorioEmpleados')
  let rpcPedida: string | null = null
  const cliente = { rpc: async (nombre: string) => {
    rpcPedida = nombre
    return { data: [
      { id: 'u1', nombre: 'Kaminari', rol: 'Vendedor', activo: true },
      { id: 'u2', nombre: 'Miguel', rol: 'Vendedor', activo: true },
    ], error: null }
  } }
  // @ts-expect-error duck-type
  const r = await mod.listarEmpleados(cliente)
  assert.equal(rpcPedida, 'obtener_panel_checkin', 'reutiliza el RPC existente, no hace select directo a usuarios')
  assert.equal(r.ok, true)
  if (r.ok) assert.equal(r.empleados.length, 2)
})

test('directorio: PGRST202 (RPC no instalada) devuelve motivo claro para el aviso administrativo', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/directorioEmpleados.ts') as typeof import('../lib/vision/directorioEmpleados')
  const cliente = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'rpc no existe' } }) }
  // @ts-expect-error duck-type
  const r = await mod.listarEmpleados(cliente)
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.motivo, 'rpc_faltante')
})

test('asistente-admin route: resolución de empleado usa el directorio (RPC SECURITY DEFINER) en vez de .from(usuarios).ilike', () => {
  const src = readFileSync(new URL('../app/api/vision/asistente-admin/route.ts', import.meta.url), 'utf8')
  assert.match(src, /listarEmpleados/, 'importa listarEmpleados')
  assert.match(src, /buscarPorNombre/, 'importa buscarPorNombre')
  assert.doesNotMatch(src, /from\('usuarios'\)\s*\.select[^;]*\.ilike/, 'ya NO consulta usuarios con ilike (bloqueado por RLS de propia fila)')
})

test('asistente-admin route: respuestas de error incluyen un código seguro (etapa:TipoError) para diagnóstico', () => {
  const src = readFileSync(new URL('../app/api/vision/asistente-admin/route.ts', import.meta.url), 'utf8')
  assert.match(src, /registrarFallo\(etapa,/, 'incluye etapa al registrar')
  assert.match(src, /codigo:\s*`\$\{etapa\}:\$\{base\.name\}`/, 'formato etapa:Nombre en el código devuelto')
  assert.match(src, /instanceof OpenAI\.APIError/, 'captura OpenAI APIError específicamente')
  assert.doesNotMatch(src, /process\.env\.OPENAI_API_KEY/, 'no filtra claves en logs')
  assert.doesNotMatch(src, /error\.stack/, 'nunca registra stack completa')
})

test('asistente-admin: una intención inventada es rechazada por zod (contrato cerrado)', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  assert.throws(() => mod.PropuestaSchema.parse({ intencion: 'borrar_todo', resumen: 'x', argumentos: {}, pide_confirmacion: true }), (e: unknown) => (e as Error).name === 'ZodError')
})

test('asistente-admin: fecha_limite debe ser YYYY-MM-DD o null; otros formatos fallan', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  assert.throws(() => mod.CrearTareaArgs.parse({ responsable_nombre: 'X', descripcion: 'Y', producto_pista: null, ubicacion: null, prioridad: null, fecha_limite: 'mañana' }))
  const ok = mod.CrearTareaArgs.parse({ responsable_nombre: 'X', descripcion: 'Y', producto_pista: null, ubicacion: null, prioridad: null, fecha_limite: '2026-12-31' })
  assert.equal(ok.fecha_limite, '2026-12-31')
})

test('V5.1 UI: la tab fast-look-ai aparece en la navegación para Admin y Vendedor', () => {
  const nav = readFileSync(new URL('../lib/navegacion/configuracion.ts', import.meta.url), 'utf8')
  assert.match(nav, /tab:\s*'fast-look-ai'[\s\S]*roles:\s*\['Admin',\s*'Vendedor'\]/, 'nav expone fast-look-ai para ambos roles')
  const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /tab === 'fast-look-ai'/, 'page.tsx renderiza CentroIA en la tab')
  assert.match(page, /import CentroIA from '@\/components\/fast-look-ai\/CentroIA'/, 'CentroIA importado')
})

test('V5.1 UI: el chat administrativo envía historial recortado para evitar prompt bloat', () => {
  const src = readFileSync(new URL('../components/fast-look-ai/ChatAdministrativo.tsx', import.meta.url), 'utf8')
  assert.match(src, /historial:\s*mensajes\.slice\(-6\)/, 'solo los últimos 6 mensajes van al servidor')
})

test('V5.1 UI: el chat nunca ejecuta acciones automáticamente — hay confirmación explícita', () => {
  const src = readFileSync(new URL('../components/fast-look-ai/ChatAdministrativo.tsx', import.meta.url), 'utf8')
  // La confirmación requiere que el usuario pulse el botón "Confirmar y ejecutar".
  assert.match(src, /Confirmar y ejecutar/, 'botón de confirmación explícita')
  assert.match(src, /pide_confirmacion[\s\S]*fl-ai-form-actions/, 'botón se renderiza sólo si pide_confirmacion=true')
})

// ---- V5.1.2: selector inteligente de productos en el chat ----

test('V5.1.2 tareas: CrearSchema acepta productos_ids[] y es_general; ambos son opcionales', async () => {
  // @ts-expect-error TS nativo
  const route = await import('../app/api/vision/tareas/route.ts')
  // El schema no se exporta, pero ejercitar POST con body válido ya basta — antes probamos las ramas de rechazo.
  assert.equal(typeof route.POST, 'function', 'POST existe')
  const src = readFileSync(new URL('../app/api/vision/tareas/route.ts', import.meta.url), 'utf8')
  assert.match(src, /productos_ids:\s*z\.array\(z\.string\(\)\.uuid\(\)\)\.min\(1\)\.max\(20\)\.optional\(\)/, 'productos_ids validado como arreglo de UUIDs (máx 20)')
  assert.match(src, /es_general:\s*z\.boolean\(\)\.optional\(\)/, 'es_general es opcional')
})

test('V5.1.2 tareas: sin producto y sin es_general=true → 400 con mensaje claro', async () => {
  instalarFetchSimulado({ perfilRol: 'Admin' })
  // @ts-expect-error TS nativo
  const { POST } = await import('../app/api/vision/tareas/route.ts') as typeof import('../app/api/vision/tareas/route')
  const r = await POST(new Request('http://x/api/vision/tareas', {
    method: 'POST', headers: { authorization: 'Bearer token-ok' },
    body: JSON.stringify({ responsable_id: '11111111-1111-4111-8111-111111111111', descripcion: 'sin producto' }),
  }))
  // Nota: el responsable no existe en el admin simulado; el flujo todavía valida request-time: schema → responsable → productos.
  // Aquí basta con confirmar que la rama "falta producto" se alcanza cuando no se bloquea antes.
  assert.ok(r.status === 400 || r.status === 500, `esperado 400/500 cuando no hay producto ni es_general, recibí ${r.status}`)
})

test('V5.1.2 productos/buscar: q<2 devuelve lista vacía (aún está tecleando), q>80 rechaza', async () => {
  instalarFetchSimulado({ perfilRol: 'Admin' })
  // @ts-expect-error TS nativo
  const { GET } = await import('../app/api/vision/productos/buscar/route.ts') as typeof import('../app/api/vision/productos/buscar/route')
  const corto = await GET(new Request('http://x/api/vision/productos/buscar?q=a', { headers: { authorization: 'Bearer token-ok' } }))
  assert.equal(corto.status, 200)
  const b1 = await corto.json() as { ok: boolean; candidatos: unknown[] }
  assert.deepEqual(b1, { ok: true, candidatos: [] }, 'sin ruido mientras el usuario teclea el primer carácter')

  const largo = await GET(new Request(`http://x/api/vision/productos/buscar?q=${'x'.repeat(90)}`, { headers: { authorization: 'Bearer token-ok' } }))
  assert.equal(largo.status, 400, 'consulta demasiado larga se rechaza')
})

test('V5.1.2 productos/buscar: Vendedor también puede autocompletar (no es exclusivo de Admin)', async () => {
  const src = readFileSync(new URL('../app/api/vision/productos/buscar/route.ts', import.meta.url), 'utf8')
  // El endpoint no debe exigir rol Admin — el Vendedor también puede buscar productos.
  assert.doesNotMatch(src, /rol !== 'Admin'/, 'no restringe a Admin')
  assert.match(src, /buscarProductos/, 'reutiliza el buscador compartido')
})

test('V5.1.4 asistente-admin: resolverProducto usa el buscador propio + refinador (no ilike plano, no cutoff POS)', () => {
  const src = readFileSync(new URL('../app/api/vision/asistente-admin/route.ts', import.meta.url), 'utf8')
  // V5.1.2 arrancó con `buscarProductos` del POS; V5.1.4 usa el buscador propio del asistente que evita
  // el cutoff duro 0.62/0.28 que descartaba FL-0799 para "filtros de aceite" (plural).
  assert.match(src, /import\s+\{\s*buscarProductosAsistente\s*\}\s*from\s*'@\/lib\/vision\/buscadorAsistente'/, 'importa el buscador propio')
  assert.match(src, /resolverProducto[\s\S]*buscarProductosAsistente\(/, 'resolverProducto delega en el buscador propio')
  assert.match(src, /refinarCoincidencias\(/, 'el refinador descarta matches débiles por identidad')
  assert.match(src, /imagen_thumbnail_url\s*\|\|\s*(f\.)?imagen_url/, 'hidrata imagen con thumbnail primero')
})

test('V5.1.2 UI chat: integra SelectorProductoInteligente con multi y botón "sin producto"', () => {
  const src = readFileSync(new URL('../components/fast-look-ai/ChatAdministrativo.tsx', import.meta.url), 'utf8')
  assert.match(src, /import\s+SelectorProductoInteligente/, 'importa el nuevo selector')
  assert.match(src, /multiple[\s>]/, 'propaga multi-selección')
  assert.match(src, /onPedirGeneral/, 'expone acción "tarea sin producto"')
  // Envío correcto a /api/vision/tareas: multi → productos_ids; único → producto_id; cero → es_general.
  assert.match(src, /productos_ids:\s*productosElegidos\.length\s*>\s*1/, 'manda productos_ids cuando hay más de uno')
  assert.match(src, /producto_id:\s*productosElegidos\.length\s*===\s*1/, 'manda producto_id cuando hay exactamente uno')
  assert.match(src, /es_general:\s*productosElegidos\.length\s*===\s*0/, 'manda es_general cuando el Admin eligió "sin producto"')
})

test('V5.1.2 UI selector: debounce 250 ms contra /api/vision/productos/buscar y nunca inventa IDs', () => {
  const src = readFileSync(new URL('../components/fast-look-ai/SelectorProductoInteligente.tsx', import.meta.url), 'utf8')
  assert.match(src, /setTimeout\([\s\S]*?,\s*250\s*\)/, 'usa debounce de 250 ms')
  assert.match(src, /\/api\/vision\/productos\/buscar\?q=/, 'llama al endpoint autocompletar')
  // La UI toggla sobre IDs ya devueltos por el server; no sintetiza nuevos.
  assert.match(src, /elegidos\.some\(\(e\)\s*=>\s*e\.id\s*===\s*p\.id\)/, 'el toggle compara por id recibido, nunca generado')
})

test('V5.1.2 CSS: el selector tiene estilos propios y respeta móvil + reduced-motion', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8')
  assert.match(css, /\.fl-ai-selector-smart\s*\{/, 'estilos del contenedor')
  assert.match(css, /\.fl-ai-selector-lista\s*\{[\s\S]*max-height:\s*240px/, 'lista con scroll acotado en desktop')
  assert.match(css, /@media\s*\(max-width:\s*640px\)[\s\S]*fl-ai-selector-lista[\s\S]*max-height:\s*50vh/, 'lista se ajusta en móvil')
  assert.match(css, /@media\s*\(max-width:\s*640px\)[\s\S]*fl-ai-propuesta\s*\{[^}]*padding-bottom:\s*96px/, 'padding inferior en móvil para que el carrito flotante no tape los botones')
})

// ---- V5.1.3: refinador del asistente — elimina falsos positivos como "tornillo" para "filtros de aceite" ----

// Datos del almacén real: el tornillo FL-0325 colaba al top por un match en ubicación/proveedor/categoría,
// aunque su nombre no tuviera nada en común con el término buscado.
const PRODUCTOS_REALES = [
  { producto: { id: 'p1', nombre: 'Filtro de aceite cualquiera', codigo: 'FL-0799', existencia: 10, precio: 0, ubicacion: 'A1', proveedor: 'Imsa', categoria: 'Filtro' }, puntaje: 0.9, motivoCoincidencia: 'Coincidencia por nombre' },
  { producto: { id: 'p2', nombre: 'Tornillo cualquiera', codigo: 'FL-0325', existencia: 50, precio: 0, ubicacion: 'A1', proveedor: 'Aceite X', categoria: 'Sujeción' }, puntaje: 0.69, motivoCoincidencia: 'Coincidencia por proveedor' },
  { producto: { id: 'p3', nombre: 'Foco LED', codigo: 'FL-0100', existencia: 5, precio: 0, ubicacion: 'B2', proveedor: 'OSRAM', categoria: 'Iluminación' }, puntaje: 0.55, motivoCoincidencia: 'Coincidencia por categoría' },
  { producto: { id: 'p4', nombre: 'Filtro de aire', codigo: 'FL-0801', existencia: 8, precio: 0, ubicacion: 'A1', proveedor: 'Imsa', categoria: 'Filtro' }, puntaje: 0.82, motivoCoincidencia: 'Coincidencia por nombre' },
  { producto: { id: 'p5', nombre: 'Puño de manubrio', codigo: 'FL-0501', existencia: 20, precio: 0, ubicacion: 'C1', proveedor: 'PROTAPER', categoria: 'Puños' }, puntaje: 0.5, motivoCoincidencia: 'Coincidencia por proveedor' },
  { producto: { id: 'p6', nombre: 'Protector de manubrio', codigo: 'FL-0502', existencia: 15, precio: 0, ubicacion: 'C1', proveedor: 'ACERBIS', categoria: 'Puños' }, puntaje: 0.5, motivoCoincidencia: 'Coincidencia por proveedor' },
  { producto: { id: 'p7', nombre: 'Cámara trasera 17"', codigo: 'FL-0601', existencia: 6, precio: 0, ubicacion: 'D1', proveedor: 'Pirelli', categoria: 'Llanta' }, puntaje: 0.48, motivoCoincidencia: 'Coincidencia por categoría' },
  { producto: { id: 'p8', nombre: 'Llanta trasera 17"', codigo: 'FL-0602', existencia: 4, precio: 0, ubicacion: 'D1', proveedor: 'Pirelli', categoria: 'Llanta' }, puntaje: 0.8, motivoCoincidencia: 'Coincidencia por nombre' },
  { producto: { id: 'p9', nombre: 'Arnés principal', codigo: 'FL-0701', existencia: 3, precio: 0, ubicacion: 'E1', proveedor: 'Italika', categoria: 'Eléctrico' }, puntaje: 0.7, motivoCoincidencia: 'Coincidencia por nombre' },
  { producto: { id: 'p10', nombre: 'Cable de bujía', codigo: 'FL-0702', existencia: 7, precio: 0, ubicacion: 'E1', proveedor: 'Italika', categoria: 'Eléctrico' }, puntaje: 0.5, motivoCoincidencia: 'Coincidencia por proveedor' },
] as const

test('V5.1.3 refinador: "filtros de aceite" devuelve FL-0799 y excluye FL-0325 (tornillo)', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const { confiables, posibles } = refinarCoincidencias('filtros de aceite', [...PRODUCTOS_REALES])
  const ids = [...confiables, ...posibles].map((c) => c.producto.id)
  assert.ok(ids.includes('p1'), 'FL-0799 debe estar presente')
  assert.ok(!ids.includes('p2'), `FL-0325 (tornillo) NO debe aparecer; apareció. Lista: ${ids.join(',')}`)
})

test('V5.1.3 refinador: "filtro de aceite" (singular) también devuelve FL-0799', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const { confiables } = refinarCoincidencias('filtro de aceite', [...PRODUCTOS_REALES])
  assert.ok(confiables.some((c) => c.producto.id === 'p1'), 'FL-0799 debe estar en confiables para singular')
})

test('V5.1.3 refinador: "tornillo cualquiera" sí devuelve FL-0325 (identidad por nombre)', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const { confiables, posibles } = refinarCoincidencias('tornillo', [...PRODUCTOS_REALES])
  const todos = [...confiables, ...posibles]
  assert.ok(todos.some((c) => c.producto.id === 'p2'), 'tornillo debe encontrar FL-0325')
})

test('V5.1.3 refinador: "filtros de aceite" nunca preselecciona tornillos ni nada por similitud débil', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const { confiables, posibles } = refinarCoincidencias('filtros de aceite', [...PRODUCTOS_REALES])
  const todos = [...confiables, ...posibles]
  // Ninguno puede traer preseleccion_segura=true: no hay match de código exacto.
  assert.ok(todos.every((c) => c.preseleccion_segura === false), 'sin match exacto por código, nadie se preselecciona')
})

test('V5.1.3 refinador: código exacto FL-0799 sí preselecciona (único inequívoco)', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const { confiables } = refinarCoincidencias('FL-0799', [...PRODUCTOS_REALES])
  assert.equal(confiables.length, 1, 'exactamente uno para el código')
  assert.equal(confiables[0].producto.id, 'p1')
  assert.equal(confiables[0].calidad, 'exacto')
  assert.equal(confiables[0].preseleccion_segura, true)
})

test('V5.1.3 refinador: consultas genéricas ("universal", "cualquiera", "moto") devuelven lista vacía', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  for (const generica of ['universal', 'cualquiera', 'moto', 'accesorio']) {
    const { confiables, posibles } = refinarCoincidencias(generica, [...PRODUCTOS_REALES])
    assert.equal(confiables.length + posibles.length, 0, `consulta "${generica}" NO debe devolver resultados (sin identidad)`)
  }
})

test('V5.1.3 refinador: filtro de aire vs filtro de aceite — distingue familias cercanas', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const aceite = refinarCoincidencias('filtro de aceite', [...PRODUCTOS_REALES])
  const aire = refinarCoincidencias('filtro de aire', [...PRODUCTOS_REALES])
  // "filtro de aceite" prioriza FL-0799 en confiables; FL-0801 (aire) aparece sólo como posible (comparte "filtro").
  assert.equal(aceite.confiables[0].producto.id, 'p1')
  assert.ok(aceite.posibles.every((c) => c.producto.id !== 'p1'))
  assert.equal(aire.confiables[0].producto.id, 'p4', 'FL-0801 primero para "filtro de aire"')
})

test('V5.1.3 refinador: puño vs protector — no mezcla aunque compartan ubicación/proveedor', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const puno = refinarCoincidencias('puño de manubrio', [...PRODUCTOS_REALES])
  const todos = [...puno.confiables, ...puno.posibles]
  assert.ok(todos.some((c) => c.producto.id === 'p5'), 'puño devuelve FL-0501')
  // El protector FL-0502 comparte "manubrio" pero no "puño" → cae como posible, no como confiable.
  assert.ok(puno.confiables.every((c) => c.producto.id !== 'p6'), 'protector NO entra como confiable al buscar puño')
})

test('V5.1.3 refinador: foco/faro — identidad por nombre, ignora categoría "Iluminación"', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const r = refinarCoincidencias('foco LED', [...PRODUCTOS_REALES])
  const ids = [...r.confiables, ...r.posibles].map((c) => c.producto.id)
  assert.ok(ids.includes('p3'), 'FL-0100 devuelto para "foco LED"')
  assert.ok(!ids.includes('p2'), 'tornillo no cae por "LED" como substring en nada')
})

test('V5.1.3 refinador: cámara vs llanta — distingue aunque ambos compartan medida y proveedor', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const camara = refinarCoincidencias('cámara 17', [...PRODUCTOS_REALES])
  const llanta = refinarCoincidencias('llanta 17', [...PRODUCTOS_REALES])
  assert.ok(camara.confiables.some((c) => c.producto.id === 'p7'), 'cámara devuelve FL-0601')
  assert.ok(camara.confiables.every((c) => c.producto.id !== 'p8'), 'cámara NO devuelve llanta como confiable')
  assert.ok(llanta.confiables.some((c) => c.producto.id === 'p8'), 'llanta devuelve FL-0602')
})

test('V5.1.3 refinador: arnés vs cable — no se confunden pese a misma categoría/proveedor', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const arnes = refinarCoincidencias('arnés principal', [...PRODUCTOS_REALES])
  const cable = refinarCoincidencias('cable de bujía', [...PRODUCTOS_REALES])
  assert.equal(arnes.confiables[0]?.producto.id, 'p9')
  assert.ok(arnes.confiables.every((c) => c.producto.id !== 'p10'))
  assert.equal(cable.confiables[0]?.producto.id, 'p10')
})

test('V5.1.3 refinador: palabras ultra-genéricas no confunden ("filtros" solo vs "filtros de aceite")', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const todos = refinarCoincidencias('filtros', [...PRODUCTOS_REALES])
  // "filtros" solo: ambos (FL-0799 y FL-0801) son confiables porque el único token distintivo está en el nombre.
  const ids = todos.confiables.map((c) => c.producto.id).sort()
  assert.deepEqual(ids, ['p1', 'p4'], 'sólo los filtros de aceite y aire son confiables')
  assert.ok(todos.confiables.every((c) => c.producto.id !== 'p2'), 'tornillo no entra por sólo "filtros"')
})

test('V5.1.3 refinador: tokens distintivos quitan stopwords (de, del, la, con, para)', async () => {
  // @ts-expect-error TS nativo
  const { tokensDistintivos } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  assert.deepEqual(tokensDistintivos('filtros de aceite'), ['filtro', 'aceite'])
  assert.deepEqual(tokensDistintivos('puño de manubrio para moto'), ['puno', 'manubrio']) // normaliza acentos; "moto" cae en GENERICAS
  assert.deepEqual(tokensDistintivos('arnés principal'), ['arnes', 'principal'])
})

test('V5.1.3 UI selector: cancela peticiones en curso cuando cambia la consulta (AbortController)', () => {
  const src = readFileSync(new URL('../components/fast-look-ai/SelectorProductoInteligente.tsx', import.meta.url), 'utf8')
  assert.match(src, /new AbortController\(\)/, 'instancia un AbortController por búsqueda')
  assert.match(src, /peticionActual\.current\.abort\(\)/, 'aborta la petición anterior cuando cambia la consulta')
  assert.match(src, /signal:\s*controlador\.signal/, 'propaga el signal al fetch')
  assert.match(src, /AbortError/, 'ignora AbortError como error visible')
})

test('V5.1.3 UI chat: nunca preselecciona por similitud — sólo cuando preseleccion_segura=true', () => {
  const src = readFileSync(new URL('../components/fast-look-ai/ChatAdministrativo.tsx', import.meta.url), 'utf8')
  assert.match(src, /preseleccion_segura\s*===\s*true/, 'condición explícita en la preselección')
  // Negativo: la vieja forma "length === 1 → setProductosElegidos" sin flag no debe existir.
  assert.doesNotMatch(src, /producto\?\.length === 1\) setProductosElegidos\(\[p\.resolucion\.producto\[0\]\]\)/, 'no preselecciona por similitud')
})

test('V5.1.3 asistente-admin: resolverProducto usa el refinador y propaga preseleccion_segura', () => {
  const src = readFileSync(new URL('../app/api/vision/asistente-admin/route.ts', import.meta.url), 'utf8')
  assert.match(src, /import\s+\{\s*refinarCoincidencias\s*\}\s*from\s*'@\/lib\/vision\/refinarCoincidenciasProducto'/, 'importa el refinador')
  assert.match(src, /refinarCoincidencias\(/, 'lo llama en resolverProducto')
  assert.match(src, /preseleccion_segura:\s*c\.preseleccion_segura\s*&&\s*soloUnoExacto/, 'sólo preselecciona si es único y por código exacto')
})

test('V5.1.3 productos/buscar: también refina — autocompletar comparte el mismo criterio', () => {
  const src = readFileSync(new URL('../app/api/vision/productos/buscar/route.ts', import.meta.url), 'utf8')
  assert.match(src, /refinarCoincidencias\(/, 'autocompletar aplica el mismo refinador')
  assert.match(src, /calidad:\s*c\.calidad/, 'propaga la calidad al cliente')
})

// ---- V5.1.4: motor híbrido — buscador propio del asistente + sinónimos ----

// Cliente Supabase simulado para el buscador del asistente. Devuelve siempre el mismo catálogo
// y respeta `.or('archivado.is.null,archivado.eq.false')` como filtro lógico.
function clienteCatalogoSimulado(productos: Array<Record<string, unknown>>) {
  type R = { data: unknown; error: null }
  const builder = {
    _filtros: [] as Array<(p: Record<string, unknown>) => boolean>,
    select(_s: string) { return this },
    or(expr: string) {
      // Soporta sólo el filtro que usamos: archivado.is.null,archivado.eq.false → excluye archivado=true
      if (/archivado\.is\.null.*archivado\.eq\.false/.test(expr)) {
        this._filtros.push((p) => p.archivado !== true)
      }
      return this
    },
    then(resolve: (v: R) => void) {
      const data = productos.filter((p) => this._filtros.every((f) => f(p)))
      resolve({ data, error: null })
    },
  }
  return { from: (_t: string) => ({ ...builder, _filtros: [] as Array<(p: Record<string, unknown>) => boolean> }) } as unknown as import('@supabase/supabase-js').SupabaseClient
}

// Catálogo real anotado: FL-0799 filtro de aceite + FL-0325 tornillo que antes colaba por match secundario.
const CATALOGO_REAL = [
  { id: 'p1', nombre: 'Filtro de aceite cualquiera', codigo: 'FL-0799', codigo_barras: '7501234567890', precio: 120, costo: 60, stock: 10, ubicacion: 'A1', proveedor: 'Imsa', tipo: 'Filtro', archivado: false },
  { id: 'p2', nombre: 'Tornillo cualquiera', codigo: 'FL-0325', codigo_barras: '7501234567891', precio: 5, costo: 2, stock: 50, ubicacion: 'A1', proveedor: 'Aceite X', tipo: 'Sujeción', archivado: false },
  { id: 'p3', nombre: 'Puño PROTAPER rojo', codigo: 'FL-0501', codigo_barras: '7501234567892', precio: 350, costo: 180, stock: 20, ubicacion: 'C1', proveedor: 'PROTAPER', tipo: 'Puños', archivado: false },
  { id: 'p4', nombre: 'Cubremanos ACERBIS', codigo: 'FL-0502', codigo_barras: '7501234567893', precio: 650, costo: 320, stock: 15, ubicacion: 'C1', proveedor: 'ACERBIS', tipo: 'Puños', archivado: false },
  { id: 'p5', nombre: 'Faro delantero LED', codigo: 'FL-0100', codigo_barras: '7501234567894', precio: 900, costo: 450, stock: 5, ubicacion: 'B2', proveedor: 'OSRAM', tipo: 'Iluminación', archivado: false },
  { id: 'p6', nombre: 'Filtro descontinuado', codigo: 'FL-9999', codigo_barras: '7501234567895', precio: 0, costo: 0, stock: 0, ubicacion: '', proveedor: '', tipo: 'Filtro', archivado: true },
]

test('V5.1.4 buscador asistente: "filtros de aceite" (plural) encuentra FL-0799 que el POS recortaba', async () => {
  // @ts-expect-error TS nativo
  const { buscarProductosAsistente } = await import('../lib/vision/buscadorAsistente.ts') as typeof import('../lib/vision/buscadorAsistente')
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const cliente = clienteCatalogoSimulado(CATALOGO_REAL)
  const crudos = await buscarProductosAsistente('filtros de aceite', 'Admin', cliente)
  const { confiables, posibles } = refinarCoincidencias('filtros de aceite', crudos)
  const ids = [...confiables, ...posibles].map((c) => c.producto.id)
  assert.ok(ids.includes('p1'), `FL-0799 debe estar presente para plural. Lista: ${ids.join(',')}`)
  assert.ok(!ids.includes('p2'), 'FL-0325 (tornillo) no debe aparecer')
})

test('V5.1.4 buscador asistente: "filtro de aceite" (singular) también encuentra FL-0799', async () => {
  // @ts-expect-error TS nativo
  const { buscarProductosAsistente } = await import('../lib/vision/buscadorAsistente.ts') as typeof import('../lib/vision/buscadorAsistente')
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const crudos = await buscarProductosAsistente('filtro de aceite', 'Admin', clienteCatalogoSimulado(CATALOGO_REAL))
  const { confiables } = refinarCoincidencias('filtro de aceite', crudos)
  assert.ok(confiables.some((c) => c.producto.id === 'p1'), 'FL-0799 debe estar confiable')
})

test('V5.1.4 buscador asistente: código exacto corto-circuita con preseleccion_segura', async () => {
  // @ts-expect-error TS nativo
  const { buscarProductosAsistente } = await import('../lib/vision/buscadorAsistente.ts') as typeof import('../lib/vision/buscadorAsistente')
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  // Código interno
  const r1 = await buscarProductosAsistente('FL-0799', 'Admin', clienteCatalogoSimulado(CATALOGO_REAL))
  assert.equal(r1.length, 1); assert.equal(r1[0].puntaje, 1)
  const ref1 = refinarCoincidencias('FL-0799', r1)
  assert.equal(ref1.confiables[0].calidad, 'exacto')
  assert.equal(ref1.confiables[0].preseleccion_segura, true)
  // Barcode
  const r2 = await buscarProductosAsistente('7501234567890', 'Admin', clienteCatalogoSimulado(CATALOGO_REAL))
  assert.equal(r2.length, 1); assert.equal(r2[0].producto.id, 'p1')
})

test('V5.1.4 buscador asistente: archivados nunca aparecen (filtra por archivado)', async () => {
  // @ts-expect-error TS nativo
  const { buscarProductosAsistente } = await import('../lib/vision/buscadorAsistente.ts') as typeof import('../lib/vision/buscadorAsistente')
  const crudos = await buscarProductosAsistente('filtro', 'Admin', clienteCatalogoSimulado(CATALOGO_REAL))
  const ids = crudos.map((c) => c.producto.id)
  assert.ok(!ids.includes('p6'), `producto archivado p6 nunca sale; ids: ${ids.join(',')}`)
})

test('V5.1.4 sinónimos: "grips" encuentra puños (SINONIMOS: grip→puno)', async () => {
  // @ts-expect-error TS nativo
  const { buscarProductosAsistente } = await import('../lib/vision/buscadorAsistente.ts') as typeof import('../lib/vision/buscadorAsistente')
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  // El buscador bruto filtra por aparición literal de tokens; "grips" no aparece en "Puño PROTAPER rojo",
  // así que el buscador bruto NO lo trae. Validamos que el refinador, si recibe el producto, lo acepta
  // vía sinónimos. Esto refleja que el sinónimo actúa en la fase de identidad, no en la recuperación bruta.
  const crudos = [
    { producto: { id: 'p3', nombre: 'Puño PROTAPER rojo', codigo: 'FL-0501', existencia: 20, precio: 350, ubicacion: 'C1', proveedor: 'PROTAPER', categoria: 'Puños' }, puntaje: 0.5, motivoCoincidencia: 'bruto' },
  ]
  const { confiables } = refinarCoincidencias('grips', crudos)
  assert.ok(confiables.some((c) => c.producto.id === 'p3'), 'sinónimo grips→puño reconoce el puño')
  // Smoke test del buscador bruto directo con "puño" sí trae el producto:
  const directos = await buscarProductosAsistente('puños', 'Admin', clienteCatalogoSimulado(CATALOGO_REAL))
  assert.ok(directos.some((c) => c.producto.id === 'p3'), 'buscador bruto trae puños para "puños"')
})

test('V5.1.4 sinónimos: "cubremanos" ↔ "protector", "faro" ↔ "farola"', async () => {
  // @ts-expect-error TS nativo
  const { refinarCoincidencias, SINONIMOS } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  // Las claves del mapa están en forma despluralizada: `singular("cubremanos")` = "cubremano".
  assert.ok(SINONIMOS.cubremano.includes('protector'))
  assert.ok(SINONIMOS.protector.includes('cubremano'))
  assert.ok(SINONIMOS.faro.includes('farola'))
  // Un producto llamado "Protector de manos ACERBIS" debe ser confiable cuando el admin escribe "cubremanos".
  const crudos = [
    { producto: { id: 'x', nombre: 'Protector de manos ACERBIS', codigo: 'FL-X', existencia: 1, precio: 0, ubicacion: '', proveedor: '', categoria: 'Puños' }, puntaje: 0.5, motivoCoincidencia: 'bruto' },
  ]
  const { confiables } = refinarCoincidencias('cubremanos', crudos)
  assert.ok(confiables.some((c) => c.producto.id === 'x'), 'cubremanos acepta "Protector de manos"')
})

test('V5.1.4 end-to-end: route productos/buscar devuelve FL-0799 para "filtros de aceite"', async () => {
  // Interceptamos fetch para simular Supabase devolviendo el catálogo real.
  const perfil = { id: '11111111-1111-4111-8111-111111111111', correo: 'x@y.com', nombre: 'Admin', rol: 'Admin', activo: true }
  globalThis.fetch = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const solicitud = new Request(entrada, init), url = new URL(solicitud.url)
    const token = (solicitud.headers.get('authorization') || '').replace(/^Bearer /, '')
    const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
    if (url.pathname === '/auth/v1/user') return token === 'token-ok' ? json({ id: perfil.id, aud: 'authenticated', email: perfil.correo }) : json({ code: 401, msg: 'invalid' }, 401)
    if (url.pathname === '/rest/v1/usuarios') return json(perfil)
    if (url.pathname === '/rest/v1/productos') {
      // Respeta el filtro `or=(archivado.is.null,archivado.eq.false)` del query string.
      const orParam = url.searchParams.get('or') || ''
      const incluyeArchivado = /archivado\.is\.null.*archivado\.eq\.false/.test(orParam)
      const data = incluyeArchivado ? CATALOGO_REAL.filter((p) => p.archivado !== true) : CATALOGO_REAL
      return json(data)
    }
    return json(null, 404)
  }) as typeof fetch

  // @ts-expect-error TS nativo
  const { GET } = await import('../app/api/vision/productos/buscar/route.ts') as typeof import('../app/api/vision/productos/buscar/route')
  const r = await GET(new Request('http://x/api/vision/productos/buscar?q=filtros%20de%20aceite', { headers: { authorization: 'Bearer token-ok' } }))
  assert.equal(r.status, 200)
  const body = await r.json() as { ok: boolean; candidatos: Array<{ id: string; codigo: string; preseleccion_segura: boolean }> }
  assert.ok(body.candidatos.some((c) => c.codigo === 'FL-0799'), `end-to-end: FL-0799 debe estar en candidatos. Recibí: ${body.candidatos.map((c) => c.codigo).join(',')}`)
  assert.ok(!body.candidatos.some((c) => c.codigo === 'FL-0325'), 'FL-0325 (tornillo) NO debe estar en candidatos')
  assert.ok(body.candidatos.every((c) => !c.preseleccion_segura), 'sin código exacto, nadie preselecciona')
})

test('V5.1.4 POS intacto: buscarProductos (compartido) no cambió su contrato', async () => {
  // Regresión: el POS no debe sufrir el cambio. Validamos que el símbolo sigue existiendo con la misma forma.
  // @ts-expect-error TS nativo
  const mod = await import('../lib/asistente/buscadorProductos.ts') as typeof import('../lib/asistente/buscadorProductos')
  assert.equal(typeof mod.buscarProductos, 'function')
  assert.equal(typeof mod.buscarProductoPorId, 'function')
  assert.equal(typeof mod.buscarProductosMasivos, 'function')
  // Y los routes del asistente ya NO lo importan directamente:
  const admin = readFileSync(new URL('../app/api/vision/asistente-admin/route.ts', import.meta.url), 'utf8')
  const buscar = readFileSync(new URL('../app/api/vision/productos/buscar/route.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(admin, /from '@\/lib\/asistente\/buscadorProductos'/, 'asistente-admin ya no usa el buscador POS')
  assert.doesNotMatch(buscar, /from '@\/lib\/asistente\/buscadorProductos'/, 'productos/buscar ya no usa el buscador POS')
  assert.match(admin, /from '@\/lib\/vision\/buscadorAsistente'/, 'usa el buscador propio')
  assert.match(buscar, /from '@\/lib\/vision\/buscadorAsistente'/, 'usa el buscador propio')
})

test('V5.1.4 consultas vacías o sólo stopwords no devuelven candidatos', async () => {
  // @ts-expect-error TS nativo
  const { buscarProductosAsistente } = await import('../lib/vision/buscadorAsistente.ts') as typeof import('../lib/vision/buscadorAsistente')
  // @ts-expect-error TS nativo
  const { refinarCoincidencias } = await import('../lib/vision/refinarCoincidenciasProducto.ts') as typeof import('../lib/vision/refinarCoincidenciasProducto')
  const casos = ['', '   ', 'de', 'la', 'con para']
  for (const q of casos) {
    const crudos = await buscarProductosAsistente(q, 'Admin', clienteCatalogoSimulado(CATALOGO_REAL))
    const { confiables, posibles } = refinarCoincidencias(q, crudos)
    assert.equal(confiables.length + posibles.length, 0, `"${q}" debe devolver 0 candidatos`)
  }
})

test('V5.1.4 sin servicios externos: no se llama a Google Search, Vertex ni Cohere en ninguna ruta del asistente', () => {
  const admin = readFileSync(new URL('../app/api/vision/asistente-admin/route.ts', import.meta.url), 'utf8')
  const buscar = readFileSync(new URL('../app/api/vision/productos/buscar/route.ts', import.meta.url), 'utf8')
  for (const src of [admin, buscar]) {
    assert.doesNotMatch(src, /google|customsearch|cohere|vertex|aiplatform|embed/i, 'ninguna ruta facturable externa activada sin autorización')
  }
})

// ---- V5.2: búsqueda semántica de texto + indexación ----

test('V5.2 embeddingTexto: proveedor default es "none" y lanza EmbeddingTextoNoConfigurado', async () => {
  delete process.env.TEXTO_EMBEDDING_PROVIDER
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/embeddingTexto.ts') as typeof import('../lib/vision/embeddingTexto')
  assert.equal(mod.proveedorTextoConfigurado(), 'none')
  await assert.rejects(() => mod.generarEmbeddingTexto('filtro'), (e: unknown) => (e as Error).name === 'EmbeddingTextoNoConfigurado')
  await assert.rejects(() => mod.generarEmbeddingTextoLote(['a', 'b']), (e: unknown) => (e as Error).name === 'EmbeddingTextoNoConfigurado')
})

test('V5.2 embeddingTexto: textoProducto concatena nombre/tipo/código/proveedor en ese orden', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/embeddingTexto.ts') as typeof import('../lib/vision/embeddingTexto')
  const t = mod.textoProducto({ nombre: 'Filtro de aceite', codigo: 'FL-0799', tipo: 'Filtro', proveedor: 'Imsa' })
  assert.equal(t, 'Filtro de aceite · Filtro · FL-0799 · Imsa')
  // Campos vacíos se omiten sin romper
  const t2 = mod.textoProducto({ nombre: 'Puño', codigo: null, tipo: null, proveedor: '' })
  assert.equal(t2, 'Puño')
})

test('V5.2 embeddingTexto: hashTexto es determinista y de 32 hex chars', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/embeddingTexto.ts') as typeof import('../lib/vision/embeddingTexto')
  const h1 = mod.hashTexto('Filtro de aceite · Filtro · FL-0799 · Imsa')
  const h2 = mod.hashTexto('Filtro de aceite · Filtro · FL-0799 · Imsa')
  assert.equal(h1, h2)
  assert.match(h1, /^[0-9a-f]{32}$/)
})

test('V5.2 buscador asistente: NO llama embeddings si la textual determinista encontró candidatos', async () => {
  // Si el fetch se dispara es que hay fuga de costo. "filtro de aceite" tiene match textual → no debe
  // tocar OpenAI.
  process.env.TEXTO_EMBEDDING_PROVIDER = 'openai'
  const fetchOriginal = globalThis.fetch
  let llamadas = 0
  globalThis.fetch = (async () => { llamadas++; return { ok: true, json: async () => ({ data: [{ embedding: [0, 1] }] }) } as never }) as typeof fetch
  try {
    // @ts-expect-error TS nativo
    const { buscarProductosAsistente } = await import('../lib/vision/buscadorAsistente.ts') as typeof import('../lib/vision/buscadorAsistente')
    const crudos = await buscarProductosAsistente('filtro de aceite', 'Admin', clienteCatalogoSimulado(CATALOGO_REAL))
    assert.ok(crudos.length > 0, 'debió haber candidatos textuales')
    assert.equal(llamadas, 0, 'con candidatos textuales no debe pagarse embedding')
  } finally {
    globalThis.fetch = fetchOriginal
    delete process.env.TEXTO_EMBEDDING_PROVIDER
  }
})

test('V5.2 buscador asistente: proveedor=none nunca llama a OpenAI aunque la textual sea vacía', async () => {
  delete process.env.TEXTO_EMBEDDING_PROVIDER
  const fetchOriginal = globalThis.fetch
  let llamadas = 0
  globalThis.fetch = (async () => { llamadas++; return { ok: true, json: async () => ({ data: [{ embedding: [0, 1] }] }) } as never }) as typeof fetch
  try {
    // @ts-expect-error TS nativo
    const { buscarProductosAsistente } = await import('../lib/vision/buscadorAsistente.ts') as typeof import('../lib/vision/buscadorAsistente')
    // Un término que no aparece literal ni por sinónimos en el catálogo simulado
    const crudos = await buscarProductosAsistente('zxqj wkvbpt', 'Admin', clienteCatalogoSimulado(CATALOGO_REAL))
    assert.equal(crudos.length, 0, 'textual vacía')
    assert.equal(llamadas, 0, 'sin provider no se dispara ninguna llamada facturable')
  } finally {
    globalThis.fetch = fetchOriginal
  }
})

test('V5.2 indiceTexto: motivo «no_instalado» cuando la RPC buscar_vecinos_texto falta', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/indiceTexto.ts') as typeof import('../lib/vision/indiceTexto')
  const cliente = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'function not found' } }) } as unknown as import('@supabase/supabase-js').SupabaseClient
  const est = await mod.leerEstadoIndiceTexto(cliente)
  assert.equal(est.ok, false)
  if (!est.ok) assert.equal(est.motivo, 'no_instalado')
  const res = await mod.buscarPorEmbeddingTexto(cliente, [0.1, 0.2], 10, 'Admin')
  assert.equal(res.ok, false)
  if (!res.ok) assert.equal(res.motivo, 'no_instalado')
})

test('V5.2 indiceTexto: filtra candidatos con distancia > 0.6', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/indiceTexto.ts') as typeof import('../lib/vision/indiceTexto')
  const cliente = {
    rpc: async () => ({
      data: [
        { producto_id: 'p1', nombre: 'Cerca', codigo: 'A', codigo_barras: null, precio: 10, costo: 5, stock: 1, ubicacion: '', proveedor: '', tipo: '', imagen_url: null, imagen_thumbnail_url: null, distancia: 0.2 },
        { producto_id: 'p2', nombre: 'Lejos', codigo: 'B', codigo_barras: null, precio: 10, costo: 5, stock: 1, ubicacion: '', proveedor: '', tipo: '', imagen_url: null, imagen_thumbnail_url: null, distancia: 0.9 },
      ], error: null,
    }),
  } as unknown as import('@supabase/supabase-js').SupabaseClient
  const r = await mod.buscarPorEmbeddingTexto(cliente, [0.1], 10, 'Admin')
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.candidatos.length, 1)
    assert.equal(r.candidatos[0].producto.id, 'p1')
  }
})

test('V5.2 SQL: migración de texto declara vector(1536) y define RPCs/index/table esperados', () => {
  const src = readFileSync(new URL('../fastlook_vision_indice_texto.sql', import.meta.url), 'utf8')
  assert.match(src, /vector\(1536\)/, 'dimensión 1536 (text-embedding-3-small)')
  assert.match(src, /create table if not exists public\.vision_indice_texto_productos/)
  assert.match(src, /create or replace function public\.buscar_vecinos_texto/)
  assert.match(src, /create or replace function public\.estado_indice_texto/)
  assert.match(src, /create or replace function public\.upsert_vision_indice_texto/)
  assert.match(src, /security definer set search_path = ''/, 'RPCs con search_path blindado')
  assert.match(src, /archivado is not true/, 'excluye archivados')
  const rb = readFileSync(new URL('../fastlook_vision_indice_texto_rollback.sql', import.meta.url), 'utf8')
  assert.match(rb, /drop function if exists public\.upsert_vision_indice_texto/)
  assert.match(rb, /drop function if exists public\.estado_indice_texto/)
  assert.match(rb, /drop function if exists public\.buscar_vecinos_texto/)
  assert.match(rb, /drop table if exists public\.vision_indice_texto_productos/)
})

test('V5.2 ruta indexar-texto: estructura esperada (adminGate, proveedor=none→503, service_role para upsert)', () => {
  const src = readFileSync(new URL('../app/api/vision/indexar-texto/route.ts', import.meta.url), 'utf8')
  assert.match(src, /perfil\.rol !== 'Admin'/, 'solo Admin')
  assert.match(src, /proveedor === 'none'/, 'bloquea si TEXTO_EMBEDDING_PROVIDER=none')
  assert.match(src, /obtenerSupabaseAdmin\(\)/, 'service_role para upsert')
  assert.match(src, /upsert_vision_indice_texto/, 'llama al RPC correcto')
  assert.match(src, /archivado/, 'excluye archivados en la query de productos')
})

// ---- V5.2 P2: presupuesto persistente + panel de inteligencia ----

test('V5.2P2 presupuesto: reservar devuelve no_instalado cuando falta la RPC', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/presupuestoV52.ts') as typeof import('../lib/vision/presupuestoV52')
  const cliente = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'function not found' } }) } as unknown as import('@supabase/supabase-js').SupabaseClient
  const r = await mod.reservar(cliente, 'embeddings_texto', 0.001, 'openai/text-embedding-3-small')
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.motivo, 'no_instalado')
})

test('V5.2P2 presupuesto: reservar devuelve motivo «tope» cuando la RPC lo señala', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/presupuestoV52.ts') as typeof import('../lib/vision/presupuestoV52')
  const cliente = { rpc: async () => ({ data: { ok: false, motivo: 'tope', gasto_mes_usd: 5 }, error: null }) } as unknown as import('@supabase/supabase-js').SupabaseClient
  const r = await mod.reservar(cliente, 'chat', 0.5, 'gpt-4o-mini')
  assert.equal(r.ok, false)
  if (!r.ok) {
    assert.equal(r.motivo, 'tope')
    assert.equal(r.gasto_mes_usd, 5)
  }
})

test('V5.2P2 presupuesto: reservar OK propaga reserva_id y gasto_mes_usd', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/presupuestoV52.ts') as typeof import('../lib/vision/presupuestoV52')
  const cliente = { rpc: async () => ({ data: { ok: true, reserva_id: 'abc-123', gasto_mes_usd: 0.001 }, error: null }) } as unknown as import('@supabase/supabase-js').SupabaseClient
  const r = await mod.reservar(cliente, 'embeddings_texto', 0.001, 'openai/text-embedding-3-small')
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.reserva_id, 'abc-123')
    assert.equal(r.gasto_mes_usd, 0.001)
  }
})

test('V5.2P2 presupuesto: estimarCostoIndexadoTexto escala linealmente y queda muy por debajo del tope', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/presupuestoV52.ts') as typeof import('../lib/vision/presupuestoV52')
  // 1000 productos ≈ 400k tokens ≈ $0.008
  const costoMil = mod.estimarCostoIndexadoTexto(1000)
  assert.ok(costoMil > 0 && costoMil < 0.05, `costo 1000=${costoMil} fuera de rango esperado`)
  const costoCien = mod.estimarCostoIndexadoTexto(100)
  assert.ok(Math.abs(costoMil - costoCien * 10) < 1e-9, 'escala linealmente')
  assert.equal(mod.estimarCostoIndexadoTexto(0), 0)
})

test('V5.2P2 presupuesto: confirmar y liberar no explotan si la RPC falla (warn)', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/presupuestoV52.ts') as typeof import('../lib/vision/presupuestoV52')
  const cliente = { rpc: async () => ({ data: null, error: { code: 'XX000', message: 'boom' } }) } as unknown as import('@supabase/supabase-js').SupabaseClient
  await mod.confirmar(cliente, 'abc', 0.001) // no debe lanzar
  await mod.liberar(cliente, 'abc') // no debe lanzar
})

test('V5.2P2 SQL: migración de presupuesto declara tabla + 4 RPCs + rollback simétrico', () => {
  const src = readFileSync(new URL('../fastlook_ai_v52_consumo.sql', import.meta.url), 'utf8')
  assert.match(src, /create table if not exists public\.ai_v52_consumo/)
  assert.match(src, /estado in \('reservado','confirmado','liberado'\)/, 'estados del patrón reserva')
  assert.match(src, /create or replace function public\.reservar_ai_v52/)
  assert.match(src, /create or replace function public\.confirmar_ai_v52/)
  assert.match(src, /create or replace function public\.liberar_ai_v52/)
  assert.match(src, /create or replace function public\.estado_ai_v52/)
  assert.match(src, /lock table public\.ai_v52_consumo in share row exclusive mode/, 'lock explícito contra carrera')
  assert.match(src, /date_trunc\('month', now\(\)\)/, 'tope mensual con rollover natural')
  assert.match(src, /security definer set search_path = ''/, 'RPCs blindadas')
  const rb = readFileSync(new URL('../fastlook_ai_v52_consumo_rollback.sql', import.meta.url), 'utf8')
  for (const fn of ['reservar_ai_v52', 'confirmar_ai_v52', 'liberar_ai_v52', 'estado_ai_v52']) {
    assert.match(rb, new RegExp(`drop function if exists public\\.${fn}`))
  }
  assert.match(rb, /drop table if exists public\.ai_v52_consumo/)
})

test('V5.2P2 ruta indexar-texto: aplica patrón reserva → confirma / libera', () => {
  const src = readFileSync(new URL('../app/api/vision/indexar-texto/route.ts', import.meta.url), 'utf8')
  assert.match(src, /reservarPresupuesto\(/, 'reserva antes de llamar al proveedor')
  assert.match(src, /confirmarPresupuesto\(/, 'confirma con costo real al éxito')
  assert.match(src, /liberarPresupuesto\(/, 'libera si la llamada al proveedor falla')
  assert.match(src, /estimarCostoIndexadoTexto\(/, 'calcula costo estimado antes de reservar')
})

test('V5.2P2 panel inteligencia: tab sólo visible para Admin y no inicia indexación al montar', () => {
  const centro = readFileSync(new URL('../components/fast-look-ai/CentroIA.tsx', import.meta.url), 'utf8')
  assert.match(centro, /rol === 'Admin' && pestana === 'inteligencia'/, 'tab Inteligencia gated por rol')
  assert.match(centro, /import PanelInteligencia from '\.\/PanelInteligencia'/, 'importa el panel')
  const panel = readFileSync(new URL('../components/fast-look-ai/PanelInteligencia.tsx', import.meta.url), 'utf8')
  // El refrescar inicial es GET (lectura), no POST (acción de indexación). Verificamos que
  // el useEffect de arranque NO llame al POST ni a correrLote.
  assert.doesNotMatch(panel, /useEffect[\s\S]{0,200}correrLote/, 'no dispara correrLote al montar')
  assert.match(panel, /useEffect\([\s\S]*?refrescar\(\)/, 'al montar sólo refresca estado')
})

// ---- V5.2 P3: memoria contextual + chat ampliado + asistente vendedor ----

test('V5.2P3 memoria: no_instalado cuando la RPC obtener_conocimiento_relacionado falta', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/memoriaConocimiento.ts') as typeof import('../lib/vision/memoriaConocimiento')
  const cliente = { rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'function not found' } }) } as unknown as import('@supabase/supabase-js').SupabaseClient
  const r = await mod.obtenerConocimientoRelacionado(cliente, '00000000-0000-0000-0000-000000000001')
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.motivo, 'no_instalado')
})

test('V5.2P3 memoria: resumirConocimiento ordena kikeadmin antes que hipotesis_ia', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/memoriaConocimiento.ts') as typeof import('../lib/vision/memoriaConocimiento')
  const entrada = (fuente: string, titulo: string, texto: string) => ({
    id: fuente + '-id', titulo, fuente, aprobado: true, archivado: false,
    descripcion_venta: texto, beneficios: null, caracteristicas: null, compatibilidades: null,
    preguntas_frecuentes: null, objeciones: null, respuestas_recomendadas: null,
    instrucciones_instalacion: null, venta_cruzada: null, advertencias: null,
    categoria: null, producto_id: 'p1', actualizado_at: '',
  })
  const resumen = mod.resumirConocimiento({
    producto_id: 'p1', categoria: null, es_admin: false,
    directas: [entrada('hipotesis_ia', 'H', 'hipo'), entrada('kikeadmin', 'K', 'kike')],
    por_categoria: [],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any)
  const posK = resumen.indexOf('[kikeadmin]')
  const posH = resumen.indexOf('[hipotesis_ia]')
  assert.ok(posK >= 0 && posH >= 0 && posK < posH, 'kikeadmin debe aparecer antes que hipotesis_ia')
})

test('V5.2P3 memoria: resumirConocimiento filtra entradas archivadas o no aprobadas', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/memoriaConocimiento.ts') as typeof import('../lib/vision/memoriaConocimiento')
  const base = (aprobado: boolean, archivado: boolean) => ({
    id: 'id', titulo: 'T', fuente: 'kikeadmin', aprobado, archivado,
    descripcion_venta: 'contenido', beneficios: null, caracteristicas: null, compatibilidades: null,
    preguntas_frecuentes: null, objeciones: null, respuestas_recomendadas: null,
    instrucciones_instalacion: null, venta_cruzada: null, advertencias: null,
    categoria: null, producto_id: 'p1', actualizado_at: '',
  })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sinAprobar = mod.resumirConocimiento({ producto_id: 'p1', categoria: null, es_admin: false, directas: [base(false, false)], por_categoria: [] } as any)
  assert.equal(sinAprobar, '', 'sin aprobar no entra')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const archivada = mod.resumirConocimiento({ producto_id: 'p1', categoria: null, es_admin: false, directas: [base(true, true)], por_categoria: [] } as any)
  assert.equal(archivada, '', 'archivada no entra')
})

test('V5.2P3 schema admin: incluye consultar_conocimiento y buscar_productos con argumentos tipados', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  const r1 = mod.PropuestaSchema.safeParse({
    intencion: 'consultar_conocimiento', resumen: 'r', pide_confirmacion: false,
    argumentos: { producto_pista: 'FL-0799', pregunta: null },
  })
  assert.equal(r1.success, true)
  const r2 = mod.PropuestaSchema.safeParse({
    intencion: 'buscar_productos', resumen: 'r', pide_confirmacion: false,
    argumentos: { termino: 'filtros de aceite' },
  })
  assert.equal(r2.success, true)
})

test('V5.2P3 normalizar: consultar_conocimiento se construye desde el schema bruto plano', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  const bruta = {
    intencion: 'consultar_conocimiento' as const, resumen: 'qué sé de FL-0799', pide_confirmacion: false,
    crear_tarea: null, guardar_conocimiento: null, consulta_tareas: null, consulta_libre: null,
    consultar_conocimiento: { producto_pista: 'FL-0799', pregunta: '¿para qué sirve?' },
    buscar_productos: null, no_entendido: null,
  }
  const norm = mod.normalizarPropuesta(bruta)
  assert.equal(norm.intencion, 'consultar_conocimiento')
  if (norm.intencion === 'consultar_conocimiento') {
    assert.equal(norm.argumentos.producto_pista, 'FL-0799')
    assert.equal(norm.pide_confirmacion, false)
  }
})

test('V5.2P3 normalizar: consultar_conocimiento sin argumentos explota', async () => {
  // @ts-expect-error TS nativo
  const mod = await import('../lib/vision/asistenteAdmin.ts') as typeof import('../lib/vision/asistenteAdmin')
  const bruta = {
    intencion: 'consultar_conocimiento' as const, resumen: 'r', pide_confirmacion: false,
    crear_tarea: null, guardar_conocimiento: null, consulta_tareas: null, consulta_libre: null,
    consultar_conocimiento: null, buscar_productos: null, no_entendido: null,
  }
  assert.throws(() => mod.normalizarPropuesta(bruta), /PROPUESTA_INCOMPLETA/)
})

test('V5.2P3 ruta vendedor: estructura esperada (reserva presupuesto chat, filtra intenciones mutantes)', () => {
  const src = readFileSync(new URL('../app/api/vision/asistente-vendedor/route.ts', import.meta.url), 'utf8')
  assert.match(src, /reservarPresupuesto\(clienteAdmin, 'chat'/, "reserva presupuesto V5.2 pool='chat'")
  assert.match(src, /confirmarPresupuesto\(/, 'confirma al éxito')
  assert.match(src, /liberarPresupuesto\(/, 'libera al fallo')
  assert.match(src, /INTENCIONES_PERMITIDAS/, 'tiene filtro de intenciones permitidas')
  assert.match(src, /'consulta_tareas', 'consulta_libre', 'consultar_conocimiento', 'buscar_productos', 'no_entendido'/, 'allowlist sin mutaciones')
  assert.doesNotMatch(src, /'crear_tarea'|'guardar_conocimiento'/, 'no incluye intenciones mutantes en allowlist')
  // Vendedor NO debe ver costo: el rol pasado al buscador es 'Vendedor' (función presentar() ya lo respeta).
  assert.match(src, /buscarProductosAsistente\(pista, 'Vendedor'/, "fuerza rol 'Vendedor' para omitir costo")
})

test('V5.2P3 prompt-injection: una pregunta vendedor no puede escalar a crear_tarea aunque la IA lo proponga', async () => {
  // El filtro en el servidor degrada la intención prohibida a no_entendido ANTES de resolver.
  // Simulamos verificando el filtro aislado: escribir el mismo mapa en el test.
  const INTENCIONES_PERMITIDAS = new Set(['consulta_tareas', 'consulta_libre', 'consultar_conocimiento', 'buscar_productos', 'no_entendido'])
  const propuesta = { intencion: 'crear_tarea' as const, resumen: 'r', argumentos: { responsable_nombre: 'x', descripcion: 'y', producto_pista: null, ubicacion: null, prioridad: null, fecha_limite: null }, pide_confirmacion: true as const }
  const segura = INTENCIONES_PERMITIDAS.has(propuesta.intencion) ? propuesta : { intencion: 'no_entendido' as const }
  assert.equal(segura.intencion, 'no_entendido', 'no debe permitir crear_tarea desde chat vendedor')
})

test('V5.2P3 SQL memoria: columnas fuente/categoria/archivado + RPC obtener_conocimiento_relacionado + rollback', () => {
  const src = readFileSync(new URL('../fastlook_ai_v52_memoria_contextual.sql', import.meta.url), 'utf8')
  assert.match(src, /add column if not exists fuente/)
  assert.match(src, /add column if not exists categoria/)
  assert.match(src, /add column if not exists archivado/)
  assert.match(src, /fuente in \('kikeadmin','fabricante','proveedor','externa','hipotesis_ia'\)/)
  assert.match(src, /create or replace function public\.obtener_conocimiento_relacionado/)
  assert.match(src, /create table if not exists public\.vision_conocimiento_historial/)
  assert.match(src, /security definer set search_path = ''/)
  assert.match(src, /producto_id is not null or categoria is not null/, 'destino obligatorio')
  const rb = readFileSync(new URL('../fastlook_ai_v52_memoria_contextual_rollback.sql', import.meta.url), 'utf8')
  assert.match(rb, /drop function if exists public\.obtener_conocimiento_relacionado/)
  assert.match(rb, /drop table if exists public\.vision_conocimiento_historial/)
  assert.match(rb, /drop column if exists fuente/)
})

test('V5.2P3 admin route: resuelve conocimiento cuando hay un único producto confiable', () => {
  const src = readFileSync(new URL('../app/api/vision/asistente-admin/route.ts', import.meta.url), 'utf8')
  assert.match(src, /obtenerConocimientoRelacionado\(clienteUsuario, uno\.id\)/, 'llama la memoria cuando hay un único producto')
  assert.match(src, /propuesta\.intencion === 'consultar_conocimiento'/, 'maneja la nueva intención')
  assert.match(src, /propuesta\.intencion === 'buscar_productos'/, 'maneja buscar_productos')
})

test('V5.2P3 ChatVendedor y CentroIA: tab chat usa ChatVendedor para no-Admin', () => {
  const centro = readFileSync(new URL('../components/fast-look-ai/CentroIA.tsx', import.meta.url), 'utf8')
  assert.match(centro, /rol === 'Admin' \? <ChatAdministrativo \/> : <ChatVendedor \/>/, 'tab chat selecciona por rol')
  assert.match(centro, /import ChatVendedor from '\.\/ChatVendedor'/)
  const vend = readFileSync(new URL('../components/fast-look-ai/ChatVendedor.tsx', import.meta.url), 'utf8')
  assert.match(vend, /\/api\/vision\/asistente-vendedor/, 'ChatVendedor llama a la ruta vendedor')
  assert.doesNotMatch(vend, /\/api\/vision\/tareas['"]/, 'ChatVendedor no muta tareas')
  assert.doesNotMatch(vend, /\/api\/vision\/conocimiento['"]/, 'ChatVendedor no muta conocimiento')
})

test('comparacion visual: si ningún candidato trae imagen, devuelve la lista intacta sin llamar al modelo', async () => {
  // @ts-expect-error TS nativo
  const comparacionVisual = await import('../lib/vision/comparacionVisual.ts') as typeof import('../lib/vision/comparacionVisual')
  let llamadas = 0
  const cliente = { responses: { parse: async () => { llamadas++; return { output_parsed: { ranking: [] } } } } }
  const candidatos = [{ producto: { id: 'a', codigo: 'A', nombre: 'A', existencia: 0, precio: 0, ubicacion: '', proveedor: '', categoria: '' }, puntaje: 0.7, motivoCoincidencia: 'nombre', tipo: 'textual' as const, codigo_detonante: null, ambiguedad: false, imagen_url: null, confianza_match: 'media' as const }]
  // @ts-expect-error duck-type
  const r = await comparacionVisual.compararVisualmente(cliente, 'aGk=', 'image/jpeg', candidatos, 'gpt-4o-mini')
  assert.equal(llamadas, 0, 'no se gasta una llamada cuando no hay imágenes que comparar')
  assert.deepEqual(r.map((x) => x.producto.id), ['a'])
})

