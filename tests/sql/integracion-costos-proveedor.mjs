// Pruebas SQL de fastlook_costos_proveedor_protegidos.sql sobre las Fases B, C, D y E, en PGlite (con pgcrypto).
// Ejecutar:  PGLITE_PATH=<ruta a @electric-sql/pglite/dist/index.js> node --test tests/sql/integracion-costos-proveedor.mjs
// Sin PGlite se omiten. Simula PostgREST: rol authenticated + claims del JWT (sub y session_id). No prueba concurrencia.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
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
const ADMIN = '00000000-0000-4000-8000-00000000000a', ADMIN2 = '00000000-0000-4000-8000-00000000000d', VEND = '00000000-0000-4000-8000-00000000000b'
const EXT = '20000000-0000-4000-8000-000000000001', IMP = '30000000-0000-4000-8000-000000000001'
const CLAVE = randomBytes(6).toString('base64url')  // 8 caracteres (el mínimo), aleatoria en cada ejecución; ninguna contraseña real en el repositorio
const k = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`

let db
const q = async (sql, p = []) => (await db.query(sql, p)).rows, uno = async (sql, p) => (await q(sql, p))[0]
// Como PostgREST: rol authenticated con sub y session_id del JWT.
const como = async (u, sesion, fn) => {
  await q("select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)", [u, JSON.stringify({ sub: u, role: 'authenticated', session_id: sesion })])
  await q('set role authenticated'); try { return await fn() } finally { await q('reset role') }
}
const rpc = (u, s, sql, p) => como(u, s, () => uno(`select ${sql} as r`, p)).then((x) => x.r)
const falla = async (pr, re) => { await assert.rejects(pr, (e) => { assert.match(String(e.message), re); return true }) }
const filas = async (ruta) => (await db.exec(archivo(ruta))).at(-1).rows
const bloque1 = (ruta) => archivo(ruta).split('-- BLOQUE 2')[0]
const catalogo = (u, s) => rpc(u, s, "public.obtener_catalogo_proveedores('',null,60,0)")
const sinCostos = (c) => c.productos.every((p) => p.ofertas.length === 0 && p.precio_venta_sugerido == null) && c.proveedores.every((p) => p.nivel_compra == null) && !c.costos_visibles
const desbloquear = (u, s, clave) => rpc(u, s, 'public.desbloquear_costos_proveedor($1)', [clave])
const huella = () => q('select codigo, precio, stock, costo from public.productos order by codigo').then(JSON.stringify)
let antes

test('instala sobre las Fases B–E: preflight en verde, migración repetible, verificación y simulación directa sin fugas', { skip: omitir }, async () => {
  db = new PGlite({ extensions: { pgcrypto } })
  await db.exec(archivo('tests/sql/esquema_base_prueba.sql'))
  for (const m of MIGRACIONES) await db.exec(archivo(m))
  // Como Supabase: pgcrypto en extensions, auth.jwt() y SELECT por defecto de authenticated sobre devoluciones.
  await db.exec(`create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions;
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
    grant execute on function auth.jwt() to anon, authenticated; grant select on table public.devoluciones to authenticated;
    insert into auth.users values ('${ADMIN}'),('${ADMIN2}'),('${VEND}');
    insert into public.usuarios (id,correo,nombre,rol,activo) values ('${ADMIN}','a@x','Kike','Admin',true),('${ADMIN2}','b@x','Otro','Admin',true),('${VEND}','v@x','Vende','Vendedor',true);
    insert into public.productos (id,codigo,nombre,precio,costo,stock) values ('10000000-0000-4000-8000-000000000001','A','Aceite',100,70,10);
    update public.catalogo_proveedores set nivel_compra = 'MAYOREO' where clave = 'CEDIS';
    insert into public.catalogo_importaciones (id,proveedor_id,archivo_nombre,archivo_sha256,creado_por,estado) select '${IMP}',id,'cedis.xlsx',repeat('a',64),'${ADMIN}','PUBLICADA' from public.catalogo_proveedores where clave='CEDIS';
    insert into public.catalogo_productos (id,proveedor_id,codigo_original,nombre,origen_archivo,ultima_importacion_id) select '${EXT}',id,'ABR3-022','ABRAZADERA','cedis.xlsx','${IMP}' from public.catalogo_proveedores where clave='CEDIS';
    insert into public.catalogo_ofertas (catalogo_producto_id,importacion_id,nivel,descuento_porcentaje,costo_efectivo) values ('${EXT}','${IMP}','MAYOREO',0,100);`)
  // Antes: Fase D entrega costos a Admin sin contraseña (lo que esta migración corrige).
  assert.equal((await catalogo(ADMIN, 's1')).productos[0].ofertas[0].costo_efectivo, 100)
  const pre = await filas('consultas/preflight_costos_proveedor.sql')
  assert.deepEqual(pre.filter((f) => !f.ok).map((f) => f.control), [])
  assert.match(pre.find((f) => f.control.startsWith('(informativo) columnas')).detalle, /devoluciones\.costo_revertido/, 'el preflight detecta la fuga de devoluciones')
  antes = await huella()
  await db.exec(archivo('fastlook_costos_proveedor_protegidos.sql'))
  await db.exec(archivo('fastlook_costos_proveedor_protegidos.sql'))  // repetible
  // Correctiva: mínimo 8. Preflight y verificación en verde; repetible; la reversión vuelve a 12 y se reaplica.
  const sinOk = async (ruta) => (await filas(ruta)).filter((f) => !f.ok).map((f) => f.control)
  assert.deepEqual(await sinOk('consultas/preflight_costos_contrasena_8.sql'), [])
  await db.exec(archivo('fastlook_costos_contrasena_8.sql')); await db.exec(archivo('fastlook_costos_contrasena_8.sql'))
  assert.deepEqual(await sinOk('consultas/verificacion_costos_contrasena_8.sql'), [])
  await db.exec(archivo('fastlook_costos_contrasena_8_rollback.sql'))
  assert.ok((await sinOk('consultas/verificacion_costos_contrasena_8.sql')).includes('mínimo 8 y máximo 200'), 'la reversión restaura el mínimo de 12')
  assert.deepEqual(await sinOk('consultas/preflight_costos_contrasena_8.sql'), [])
  await db.exec(archivo('fastlook_costos_contrasena_8.sql'))
  assert.deepEqual((await db.exec(bloque1('consultas/verificacion_costos_proveedor.sql'))).at(-1).rows.filter((f) => !f.ok).map((f) => f.control), [])
  const verificacion = archivo('consultas/verificacion_costos_proveedor.sql')
  const bloque2 = verificacion.slice(verificacion.indexOf('-- BLOQUE 2'))
  await db.exec(bloque2)  // simulación directa: aborta si hay fuga
  await db.exec('grant select on table public.catalogo_ofertas to authenticated')  // fuga provocada: el bloque 2 debe detectarla
  await falla(db.exec(bloque2), /FUGA_VENDEDOR_OFERTAS/)
  await db.exec('rollback; revoke select on table public.catalogo_ofertas from authenticated')
  // Compatibilidad: las verificaciones de las fases instaladas siguen en verde.
  for (const v of ['consultas/verificacion_catalogo_piloto_seguro.sql', 'consultas/verificacion_seguridad.sql', 'consultas/verificacion_fase_d.sql'])
    assert.deepEqual((await filas(v)).filter((f) => !f.ok).map((f) => f.control ?? f.verificacion ?? JSON.stringify(f)), [], v)
  assert.equal(await huella(), antes, 'la migración no toca productos, precios, costos ni existencias')
})

test('sin contraseña configurada falla cerrado: nadie ve costos ni puede desbloquear', { skip: omitir }, async () => {
  const c = await catalogo(ADMIN, 's1')
  assert.ok(sinCostos(c)); assert.equal(c.desbloqueo_disponible, false); assert.equal(Number(c.productos[0].precio_venta), 130, 'precio de venta ×1.30 intacto')
  assert.deepEqual(await desbloquear(ADMIN, 's1', CLAVE), { ok: false, codigo: 'NO_CONFIGURADO' })
})

test('la contraseña sólo la fija un Admin autorizado por el dueño (SQL Editor); se guarda como bcrypt', { skip: omitir }, async () => {
  await falla(rpc(ADMIN, 's1', 'public.configurar_contrasena_costos_proveedor($1)', [CLAVE]), /SIN_AUTORIZACION/)
  await falla(rpc(ADMIN, 's1', "public.autorizar_contrasena_costos_proveedor('a@x')"), /permission denied/)
  await falla(q("select public.autorizar_contrasena_costos_proveedor('v@x')"), /ADMIN_INEXISTENTE/)
  await q("select public.autorizar_contrasena_costos_proveedor('A@X ')")  // dueño, desde el SQL Editor
  await falla(rpc(ADMIN2, 's1', 'public.configurar_contrasena_costos_proveedor($1)', [CLAVE]), /SIN_AUTORIZACION/, 'otro Admin no aprovecha la autorización')
  await falla(rpc(VEND, 's1', 'public.configurar_contrasena_costos_proveedor($1)', [CLAVE]), /SIN_AUTORIZACION/)
  await falla(rpc(ADMIN, 's1', 'public.configurar_contrasena_costos_proveedor($1)', ['corta']), /CONTRASENA_INVALIDA/)
  await falla(rpc(ADMIN, 's1', 'public.configurar_contrasena_costos_proveedor($1)', [CLAVE.slice(0, 7)]), /CONTRASENA_INVALIDA: Usa entre 8/, '7 caracteres no')
  await falla(rpc(ADMIN, 's1', 'public.configurar_contrasena_costos_proveedor($1)', ['x'.repeat(201)]), /CONTRASENA_INVALIDA/)
  assert.equal((await rpc(ADMIN, 's1', 'public.configurar_contrasena_costos_proveedor($1)', [CLAVE])).ok, true)
  await falla(rpc(ADMIN, 's1', 'public.configurar_contrasena_costos_proveedor($1)', [CLAVE]), /SIN_AUTORIZACION/, 'la autorización se consume')
  const { hash } = await uno('select hash from public.costos_proveedor_config')
  assert.match(hash, /^\$2a\$12\$/); assert.ok(!hash.includes(CLAVE))
  assert.equal(Number((await uno("select count(*) n from public.costos_proveedor_eventos where evento in ('AUTORIZACION','CONTRASENA_CONFIGURADA')")).n), 2)
})

test('Vendedor nunca recibe costos ni puede desbloquear; las lecturas directas a Supabase se rechazan', { skip: omitir }, async () => {
  const c = await catalogo(VEND, 'sv')
  assert.ok(sinCostos(c)); assert.equal(c.desbloqueo_disponible, false); assert.equal(Number(c.productos[0].precio_venta), 130)
  await falla(desbloquear(VEND, 'sv', CLAVE), /ROL_NO_PERMITIDO/)
  await falla(rpc(VEND, 'sv', 'public.obtener_sugerencias_precio_admin()'), /ROL_NO_PERMITIDO/)
  for (const sql of ['select public._costos_proveedor_expira()', 'select * from public.costos_proveedor_config', 'select * from public.costos_proveedor_permisos',
    'select * from public.costos_proveedor_intentos', 'select * from public.costos_proveedor_eventos', 'select * from public.catalogo_ofertas',
    'select costo_unitario from public.ventas_catalogo_proveedores', 'select costo_revertido from public.devoluciones', 'select utilidad_revertida from public.devoluciones',
    "select public.autorizar_contrasena_costos_proveedor('v@x')", 'select * from public._oferta_vigente_catalogo(null)'])
    await falla(como(VEND, 'sv', () => q(sql)), /permission denied/)
  // Ni insertándose un permiso a mano.
  await falla(como(VEND, 'sv', () => q(`insert into public.costos_proveedor_permisos values ('${VEND}','sv',now()+interval '1 hour')`)), /permission denied/)
  assert.deepEqual(await rpc(VEND, 'sv', 'public.estado_costos_proveedor()'), { disponible: false, visibles: false, expira: null, bloqueado_hasta: null, puede_configurar: false })
})

test('5 contraseñas incorrectas bloquean 15 minutos (persistente, por usuario); al vencer se cuenta de nuevo', { skip: omitir }, async () => {
  for (const restantes of [4, 3, 2, 1]) assert.deepEqual(await desbloquear(ADMIN, 's1', 'mala-contrasena'), { ok: false, codigo: 'INCORRECTA', restantes })
  assert.equal((await desbloquear(ADMIN, 's1', 'mala-contrasena')).codigo, 'BLOQUEADO')
  assert.equal((await desbloquear(ADMIN, 's1', CLAVE)).codigo, 'BLOQUEADO', 'ni la correcta entra durante el bloqueo')
  assert.ok((await rpc(ADMIN, 's1', 'public.estado_costos_proveedor()')).bloqueado_hasta)
  assert.ok(sinCostos(await catalogo(ADMIN, 's1')))
  assert.equal((await desbloquear(ADMIN2, 's2', CLAVE)).ok, true, 'el bloqueo es del usuario, no global'); await rpc(ADMIN2, 's2', 'public.bloquear_costos_proveedor()')
  await q("update public.costos_proveedor_intentos set bloqueado_hasta = now() - interval '1 second' where usuario_id = $1", [ADMIN])  // pasan 15 min
  assert.deepEqual(await desbloquear(ADMIN, 's1', 'mala-contrasena'), { ok: false, codigo: 'INCORRECTA', restantes: 4 })
  assert.equal((await desbloquear(ADMIN, 's1', CLAVE)).ok, true)
  assert.equal(Number((await uno('select fallos from public.costos_proveedor_intentos where usuario_id=$1', [ADMIN])).fallos), 0)
  const ev = (await q('select evento, count(*)::int n from public.costos_proveedor_eventos where usuario_id=$1 group by 1', [ADMIN])).reduce((o, r) => ({ ...o, [r.evento]: r.n }), {})
  assert.deepEqual([ev.FALLO, ev.BLOQUEO, ev.DESBLOQUEO], [5, 1, 1])
})

test('permiso de 15 min sólo para ese Admin y esa sesión; cerrar, expirar o desactivar al Admin oculta los costos', { skip: omitir }, async () => {
  const c = await catalogo(ADMIN, 's1')
  assert.equal(c.costos_visibles, true); assert.equal(c.productos[0].ofertas[0].costo_efectivo, 100)
  assert.equal(Number(c.productos[0].precio_venta_sugerido), 130); assert.equal(c.proveedores.find((p) => p.clave === 'CEDIS').nivel_compra, 'MAYOREO')
  const min = (new Date(c.costos_expiran) - Date.now()) / 60000; assert.ok(min > 14 && min <= 15, `expira en ${min} min`)
  assert.ok(sinCostos(await catalogo(ADMIN, 'otra-sesion')), 'otra sesión (otro dispositivo o tras cerrar sesión)')
  assert.ok(sinCostos(await catalogo(ADMIN2, 's1')), 'otro Admin con el mismo session_id')
  assert.ok(sinCostos(await catalogo(VEND, 's1')))
  await q("update public.usuarios set activo = false where id = $1", [ADMIN])
  await falla(catalogo(ADMIN, 's1'), /ROL_NO_PERMITIDO/); await q("update public.usuarios set activo = true where id = $1", [ADMIN])
  await q("update public.usuarios set rol = 'Vendedor' where id = $1", [ADMIN])
  assert.ok(sinCostos(await catalogo(ADMIN, 's1')), 'si deja de ser Admin, el permiso no sirve'); await q("update public.usuarios set rol = 'Admin' where id = $1", [ADMIN])
  await q("update public.costos_proveedor_permisos set expira = now() - interval '1 second' where usuario_id = $1", [ADMIN])  // pasan 15 min
  assert.ok(sinCostos(await catalogo(ADMIN, 's1')), 'expirado')
  await desbloquear(ADMIN, 's1', CLAVE); assert.equal((await catalogo(ADMIN, 's1')).costos_visibles, true)
  await rpc(ADMIN, 's1', 'public.bloquear_costos_proveedor()')
  assert.ok(sinCostos(await catalogo(ADMIN, 's1')), 'botón de ojo cerrado')
  assert.equal(Number((await catalogo(ADMIN, 's1')).productos[0].precio_venta), 130)
})

test('Sugerencias de precio: costo y margen de proveedor sólo con permiso; la evidencia y los precios no cambian', { skip: omitir }, async () => {
  for (const n of [1, 2, 3, 4]) await como(VEND, 'sv', () => q('select public.procesar_venta($1,$2,$3::jsonb)', [k(n), 'Efectivo',
    JSON.stringify([{ catalogo_producto_id: EXT, cantidad: 1, precio_unitario: 140, motivo_precio: 'CANDIDATO_PRECIO_OFICIAL' }])]))
  const ext = async () => (await rpc(ADMIN, 's1', 'public.obtener_sugerencias_precio_admin()')).find((s) => s.tipo === 'externo')
  const bloqueada = await ext()
  assert.deepEqual([Number(bloqueada.precio_anterior), Number(bloqueada.precio_candidato), bloqueada.tickets, bloqueada.costo, bloqueada.margen_estimado_pct], [130, 140, 4, null, null])
  await desbloquear(ADMIN, 's1', CLAVE)
  const abierta = await ext()
  assert.deepEqual([Number(abierta.costo), Number(abierta.margen_estimado_pct)], [100, 28.6])
  await rpc(ADMIN, 's1', 'public.bloquear_costos_proveedor()')
})

test('ventas externas, tickets y devoluciones siguen funcionando; el costo se sigue registrando para el Corte', { skip: omitir }, async () => {
  const venta = await como(VEND, 'sv', () => uno('select public.procesar_venta($1,$2,$3::jsonb) r', [k(10), 'Efectivo', JSON.stringify([{ catalogo_producto_id: EXT, cantidad: 2 }])])).then((x) => x.r)
  assert.equal(Number(venta.total), 260)
  const linea = await como(VEND, 'sv', () => uno('select id, precio, total from public.ventas_catalogo_proveedores where ticket_id = $1', [venta.ticket_id]))
  assert.deepEqual([Number(linea.precio), Number(linea.total)], [130, 260])
  const dev = await como(VEND, 'sv', () => uno(`select public.procesar_devolucion_mixta($1,'Defecto',$2::jsonb,'[]'::jsonb,null) r`, [k(11), JSON.stringify([{ venta_externa_id: linea.id, cantidad: 1 }])])).then((x) => x.r)
  assert.equal(Number(dev.total_devuelto), 130)
  // El servidor (Corte, service role) sí ve el costo; la app (authenticated) lee lo que usa sin él.
  const cab = await uno('select costo_revertido, utilidad_revertida from public.devoluciones where id = $1', [dev.devolucion_id])
  assert.deepEqual([Number(cab.costo_revertido), Number(cab.utilidad_revertida)], [100, 30])
  await como(VEND, 'sv', () => q('select id,ticket_id,folio,total_devuelto,metodo_pago,motivo,motivo_otro,usuario_nombre,created_at from public.devoluciones'))
  assert.equal(await huella(), antes, 'productos, precios y existencias intactos')
})

test('cambiar la contraseña cierra todos los permisos abiertos', { skip: omitir }, async () => {
  await desbloquear(ADMIN, 's1', CLAVE); await desbloquear(ADMIN2, 's2', CLAVE)
  await q("select public.autorizar_contrasena_costos_proveedor('b@x')")
  await rpc(ADMIN2, 's2', 'public.configurar_contrasena_costos_proveedor($1)', [CLAVE + '-nueva'])
  assert.ok(sinCostos(await catalogo(ADMIN, 's1'))); assert.ok(sinCostos(await catalogo(ADMIN2, 's2')))
  assert.equal((await desbloquear(ADMIN, 's1', CLAVE)).codigo, 'INCORRECTA', 'la anterior ya no sirve')
  assert.equal((await desbloquear(ADMIN, 's1', CLAVE + '-nueva')).ok, true)
})

test('reversión: vuelve a la Fase D, es repetible, conserva datos y permite reinstalar', { skip: omitir }, async () => {
  await db.exec(archivo('fastlook_costos_proveedor_protegidos_rollback.sql'))
  await db.exec(archivo('fastlook_costos_proveedor_protegidos_rollback.sql'))
  assert.equal((await catalogo(ADMIN2, 'cualquiera')).productos[0].ofertas[0].costo_efectivo, 100, 'Fase D: Admin ve costos sin contraseña')
  assert.ok((await catalogo(VEND, 'sv')).productos.every((p) => p.ofertas.length === 0), 'Fase D: Vendedor sin ofertas (precio sugerido visible, como antes)')
  assert.equal(await uno("select to_regprocedure('public.desbloquear_costos_proveedor(text)') r").then((x) => x.r), null)
  await como(VEND, 'sv', () => q('select costo_revertido from public.devoluciones'))  // lectura por tabla restaurada
  for (const v of ['consultas/verificacion_catalogo_piloto_seguro.sql', 'consultas/verificacion_fase_d.sql'])
    assert.deepEqual((await filas(v)).filter((f) => !f.ok).length, 0, v)
  await db.exec(archivo('fastlook_costos_proveedor_protegidos.sql'))
  assert.deepEqual((await db.exec(bloque1('consultas/verificacion_costos_proveedor.sql'))).at(-1).rows.filter((f) => !f.ok).map((f) => f.control), [])
  assert.equal((await catalogo(ADMIN2, 's9')).desbloqueo_disponible, true, 'reinstalada sin reconfigurar: el hash se conservó')
  assert.ok(sinCostos(await catalogo(ADMIN2, 's9')))
  assert.equal(await huella(), antes)
})
