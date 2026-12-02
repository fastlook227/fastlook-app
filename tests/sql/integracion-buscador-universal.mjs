// Buscador universal (fastlook_buscador_universal.sql) contra el SQL real, en PGlite.
// Ejecutar:  PGLITE_PATH=<ruta a @electric-sql/pglite/dist/index.js> node --test tests/sql/integracion-buscador-universal.mjs
// Sin PGlite con pgcrypto se omiten. Una sola conexión: no prueba el JWT real de PostgREST.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

let PGlite = null, pgcrypto = null
try {
  const base = process.env.PGLITE_PATH ? pathToFileURL(process.env.PGLITE_PATH).href : null
  ;({ PGlite } = await import(base ?? '@electric-sql/pglite'))
  ;({ pgcrypto } = await import(base ? new URL('./contrib/pgcrypto.js', base).href : '@electric-sql/pglite/contrib/pgcrypto'))
} catch { /* se omite */ }
const omitir = PGlite && pgcrypto ? false : 'PGlite con pgcrypto no instalado'
const archivo = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8')
const MIGRACIONES = ['fastlook_ventas_tickets_estado.sql', 'fastlook_venta_rapida_voz.sql', 'fastlook_venta_voz_fix_inmutables.sql', 'fastlook_fase_pos_usb.sql',
  'fastlook_fix_rls_productos_admin.sql', 'fastlook_fix_productos_historicos.sql', 'fastlook_devoluciones_personalizadas.sql', 'fastlook_seguridad_tablas_operativas.sql',
  'fastlook_inventario_stock_negativo.sql', 'fastlook_catalogo_proveedores.sql', 'fastlook_venta_flexible_proveedores.sql', 'fastlook_catalogo_piloto_seguro.sql']
const ADMIN = '00000000-0000-4000-8000-00000000000a', VEND = '00000000-0000-4000-8000-00000000000b', INACTIVO = '00000000-0000-4000-8000-00000000000c'
const INV = '10000000-0000-4000-8000-0000000000a1', RELLENO = 6000

let db
const q = async (sql, p = []) => (await db.query(sql, p)).rows, uno = async (sql, p) => (await q(sql, p))[0]
const como = async (u, fn) => { await q("select set_config('request.jwt.claim.sub',$1,false)", [u]); await q('set role authenticated'); try { return await fn() } finally { await q('reset role') } }
const buscar = (u, texto, codigos = null, limite = 24, offset = 0) => como(u, () => uno('select public.buscar_catalogo_venta($1,$2,$3,$4) as r', [texto, codigos, limite, offset])).then((x) => x.r)
const codigos = (r) => r.productos.map((p) => `${p.codigo_original}:${p.coincidencia}`)
const huella = () => q(`select (select json_agg(t order by id) from (select id, codigo_original, nombre, imagen_url, precio_venta_override, activo from public.catalogo_productos) t)::text a,
  (select json_agg(o order by id) from public.catalogo_ofertas o)::text b, (select json_agg(p order by id) from (select id, precio, costo, stock from public.productos) p)::text c`).then(JSON.stringify)
let antes

test('instala la migración (repetible) y la verificación queda en verde', { skip: omitir }, async () => {
  db = new PGlite({ extensions: { pgcrypto } }); await db.exec(archivo('tests/sql/esquema_base_prueba.sql'))
  for (const m of MIGRACIONES) await db.exec(archivo(m))
  await db.exec(`create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions;
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$; grant execute on function auth.jwt() to authenticated;`)
  await db.exec(archivo('fastlook_costos_proveedor_protegidos.sql'))
  await db.exec(`insert into auth.users values ('${ADMIN}'),('${VEND}'),('${INACTIVO}');
    insert into public.usuarios (id,correo,nombre,rol,activo) values ('${ADMIN}','a@x','A','Admin',true),('${VEND}','v@x','V','Vendedor',true),('${INACTIVO}','i@x','I','Vendedor',false);
    insert into public.productos (id,codigo,nombre,tipo,precio,costo,stock,stock_minimo) values ('${INV}','FL-0001','ACEITE FAST LOOK 1L','ACEITES',110,70,4,1);
    update public.catalogo_proveedores set nivel_compra = case clave when 'REMO' then 'LISTA' when 'CEDIS' then 'MAYOREO' else '15%' end;
    insert into public.catalogo_importaciones (proveedor_id, archivo_nombre, archivo_sha256, estado, creado_por)
      select id, clave || '.json', md5(clave), 'PUBLICADA', '${ADMIN}' from public.catalogo_proveedores;
    create function pg_temp.art(p_prov text, p_codigo text, p_nombre text, p_barras text, p_compat text[], p_costo numeric, p_activo boolean default true, p_ambiguo boolean default false) returns uuid language sql as $$
      with ins as (insert into public.catalogo_productos (proveedor_id, codigo_original, codigo_barras, nombre, marca, compatibilidades, origen_archivo, ultima_importacion_id, activo, ambiguo)
        select pr.id, p_codigo, p_barras, p_nombre, 'MARCA', p_compat, 'x', i.id, p_activo, p_ambiguo from public.catalogo_proveedores pr join public.catalogo_importaciones i on i.proveedor_id = pr.id where pr.clave = p_prov returning id, ultima_importacion_id, proveedor_id),
      o as (insert into public.catalogo_ofertas (catalogo_producto_id, importacion_id, nivel, descuento_porcentaje, costo_efectivo)
        select ins.id, ins.ultima_importacion_id, pr.nivel_compra, 0, p_costo from ins join public.catalogo_proveedores pr on pr.id = ins.proveedor_id returning 1)
      select id from ins $$;
    select pg_temp.art('CEDIS', 'DFS-108', 'FILTRO DE ACEITE DEPORTIVO', null, array['ITALIKA FT150', 'DM 150'], 50);
    select pg_temp.art('CEDIS', 'DFS-1080', 'FILTRO DE AIRE', null, '{}', 20);
    select pg_temp.art('REMO', 'K10', 'BALATA DELANTERA', '7501234567890', array['HONDA CGL 125'], 30);
    select pg_temp.art('AQUILA', 'BOL-110', 'FOCO H4 LED', null, '{}', 10);
    select pg_temp.art('AQUILA', 'APAGADO-1', 'FILTRO DE ACEITE RETIRADO', null, '{}', 10, false);
    select pg_temp.art('REMO', 'CAD-50%', 'CADENA 428 AL 50%_ESPECIAL', null, '{}', 40);
    insert into public.catalogo_vinculos_inventario (catalogo_producto_id, producto_id, confirmado_por) select pg_temp.art('CEDIS', 'ACE-9', 'ACEITE 1L', null, '{}', 70), '${INV}', '${ADMIN}';
    insert into public.catalogo_productos (proveedor_id, codigo_original, nombre, origen_archivo, ultima_importacion_id)
      select pr.id, 'RELL-' || g, 'ARTICULO RELLENO ' || g, 'x', i.id from public.catalogo_proveedores pr join public.catalogo_importaciones i on i.proveedor_id = pr.id, generate_series(1, ${RELLENO}) g where pr.clave = 'REMO';`)
  await db.exec(archivo('fastlook_buscador_universal.sql'))
  await db.exec(archivo('fastlook_buscador_universal.sql'))  // repetible
  assert.deepEqual((await db.exec(archivo('consultas/verificacion_buscador_universal.sql'))).at(-1).rows.filter((f) => !f.ok), [])
  antes = await huella()
})

test('texto: exacta (sin importar espacios, guiones ni mayúsculas) antes que prefijo y parcial', { skip: omitir }, async () => {
  assert.deepEqual(codigos(await buscar(VEND, 'dfs 108')), ['DFS-108:EXACTA', 'DFS-1080:PREFIJO'])
  assert.deepEqual(codigos(await buscar(VEND, 'DFS-108')), ['DFS-108:EXACTA', 'DFS-1080:PREFIJO'])
  assert.deepEqual(codigos(await buscar(VEND, '7501234567890')), ['K10:EXACTA'], 'código de barras')
  assert.deepEqual(codigos(await buscar(VEND, 'filtro aceite')), ['DFS-108:PARCIAL'], 'todas las palabras, en cualquier orden; el inactivo no aparece')
  assert.deepEqual(codigos(await buscar(VEND, 'ft150')), ['DFS-108:PARCIAL'], 'compatibilidad')
  assert.deepEqual(codigos(await buscar(VEND, 'cgl 125 balata')), ['K10:PARCIAL'])
})

test('claves del escáner: exacta o sugerencia por confusión O/0 e I/L/1; nunca otra cosa', { skip: omitir }, async () => {
  assert.deepEqual(codigos(await buscar(VEND, '', ['dfs108', 'k 10'])), ['K10:EXACTA', 'DFS-108:EXACTA'], 'varias claves; mismo rango, por nombre')
  const r = await buscar(VEND, '', ['DFS-108', 'B0L-1I0', 'XYZ-999'])
  assert.deepEqual(r.productos.map((p) => [p.codigo_original, p.coincidencia]).sort(), [['BOL-110', 'APROXIMADA'], ['DFS-108', 'EXACTA']])
  assert.equal(r.productos[0].coincidencia, 'EXACTA', 'exactas primero')
  assert.deepEqual(codigos(await buscar(VEND, 'texto ignorado', ['ab'])), [], 'claves de menos de 3 caracteres no buscan nada')
})

test('precio vigente, vínculo con inventario y ningún costo u oferta en la respuesta', { skip: omitir }, async () => {
  const r = await buscar(VEND, 'dfs 108')
  assert.equal(Number(r.productos[0].precio_venta), 65, '50 × 1.30')
  const vinculado = (await buscar(VEND, 'ACE-9')).productos.find((p) => p.codigo_original === 'ACE-9')
  assert.equal(vinculado.inventario_producto_id, INV); assert.equal(Number(vinculado.inventario_precio), 110)
  for (const u of [VEND, ADMIN]) assert.doesNotMatch(JSON.stringify(await buscar(u, 'a')), /costo|ofertas|nivel_compra/i, 'ni siquiera para Admin')
})

test('permisos: Admin y Vendedor activos; inactivo y sin perfil rechazados; anon no ejecuta', { skip: omitir }, async () => {
  assert.equal((await buscar(ADMIN, 'k10')).productos.length, 1)
  await assert.rejects(buscar(INACTIVO, 'k10'), /ROL_NO_PERMITIDO/)
  await assert.rejects(buscar('00000000-0000-4000-8000-0000000000ff', 'k10'), /ROL_NO_PERMITIDO/)
  await q('set role anon'); try { await assert.rejects(q("select public.buscar_catalogo_venta('k10')"), /permission denied/) } finally { await q('reset role') }
  await como(VEND, () => assert.rejects(q("select public._clave_busqueda_catalogo('x')"), /permission denied/))
})

test('comodines literales, consultas cortas y paginación con tope de 50', { skip: omitir }, async () => {
  assert.deepEqual(codigos(await buscar(VEND, '50%_esp')), ['CAD-50%:PARCIAL'], '% y _ no son comodines')
  assert.deepEqual(codigos(await buscar(VEND, '%')), [], 'una sola letra o símbolo no busca')
  assert.deepEqual(codigos(await buscar(VEND, '   ')), [])
  const p1 = await buscar(VEND, 'relleno', null, 500, 0)
  assert.equal(p1.productos.length, 50); assert.equal(p1.hay_mas, true)
  const p2 = await buscar(VEND, 'relleno', null, 50, 50)
  assert.equal(new Set([...p1.productos, ...p2.productos].map((p) => p.id)).size, 100, 'páginas sin repetidos')
  const ultima = await buscar(VEND, 'relleno', null, 50, RELLENO - 10)
  assert.equal(ultima.productos.length, 10); assert.equal(ultima.hay_mas, false)
})

test('rendimiento: búsqueda sobre más de 6,000 artículos en una cota razonable (PGlite es más lento que PostgreSQL)', { skip: omitir }, async () => {
  for (const [texto, claves] of [['filtro aceite', null], ['relleno 5999', null], ['', ['DFS-108', 'B0L-1I0']]]) {
    const t = performance.now(); await buscar(VEND, texto, claves); const ms = performance.now() - t
    console.log(`  ${texto || claves}: ${Math.round(ms)} ms`)
    assert.ok(ms < 1500, `${texto}: ${ms} ms`)
  }
})

test('sólo lectura: catálogo, ofertas, precios, costos y existencias idénticos', { skip: omitir }, async () => {
  assert.equal(await huella(), antes)
})
