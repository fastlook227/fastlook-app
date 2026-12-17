// Pruebas SQL integradas en Postgres real (PGlite, WASM) para la fase 4 de Check In (pausas no remuneradas).
// Ejecutar: PGLITE_PATH=<ruta> node --import ./tests/resolver-ts.mjs --test tests/sql/integracion-pausas-checkin.mjs
// Carga fases reales 1→2→(fase3 stub)→fix→reorg→4 encima de esquema_base_prueba.sql. La fase 3 real toca
// storage.buckets/objects (no disponibles en PGlite); el stub agrega sólo las columnas que la reorg consulta.
// Límite: una sola conexión (sin concurrencia real); el lock unificado se verifica por introspección.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import test from 'node:test'

const archivo = (ruta) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8')
let PGlite = null
try { ({ PGlite } = await import(process.env.PGLITE_PATH ? pathToFileURL(process.env.PGLITE_PATH).href : '@electric-sql/pglite')) } catch { /* se omite */ }
const omitir = PGlite ? false : 'PGlite no instalado'

const KIKE = '00000000-0000-4000-8000-00000000001a'
const ADMX = '00000000-0000-4000-8000-00000000002a'
const VEND = '00000000-0000-4000-8000-00000000003a'
const VND2 = '00000000-0000-4000-8000-00000000004a'

// La reorg consulta trabajos_mecanicos.foto_ruta/foto_expira_at/foto_eliminada_at (añadidas por fase 3).
// En producción esas columnas vienen de fase 3; aquí solo las agregamos sin tocar storage.
const FASE3_STUB = `
alter table public.trabajos_mecanicos
  add column if not exists foto_ruta text,
  add column if not exists foto_mime text,
  add column if not exists foto_expira_at timestamptz,
  add column if not exists foto_eliminada_at timestamptz;
create or replace function public.es_admin_fotos_trabajos() returns boolean language sql stable security definer set search_path = '' as $$ select false $$;
`

let db
const q = async (sql, params = []) => (await db.query(sql, params)).rows
const uno = async (sql, params = []) => (await q(sql, params))[0]
const como = (usuario) => q(`select set_config('request.jwt.claim.sub', $1, false)`, [usuario ?? ''])
const rpc = async (sql, params) => (await uno(`select ${sql} as r`, params)).r
const falla = async (promesa, codigo) => assert.rejects(promesa, (e) => (assert.match(String(e.message), codigo), true))
const contar = async (tabla, donde = 'true', params = []) => Number((await uno(`select count(*) n from ${tabla} where ${donde}`, params)).n)

const instalar = async () => {
  db = new PGlite()
  await db.exec(archivo('tests/sql/esquema_base_prueba.sql'))
  await db.exec(archivo('fastlook_fase1_checkin.sql'))
  await db.exec(archivo('fastlook_fase2_asistencias_comisiones.sql'))
  await db.exec(FASE3_STUB)
  await db.exec(archivo('fastlook_fix_checkin_produccion.sql'))
  await db.exec(archivo('fastlook_reorganizacion_checkin_nomina.sql'))
  await db.exec(`
    insert into auth.users (id) values ('${KIKE}'),('${ADMX}'),('${VEND}'),('${VND2}');
    insert into public.usuarios (id,correo,nombre,rol,activo) values
      ('${KIKE}','k@x','Kike','Admin',true),
      ('${ADMX}','a@x','Ada','Admin',true),
      ('${VEND}','v@x','Vale','Vendedor',true),
      ('${VND2}','w@x','Vale2','Vendedor',true);
    insert into public.configuracion_kikeadmin (id, usuario_id) values (true, '${KIKE}');
    insert into public.productos (codigo,nombre,precio,costo,stock,archivado) values
      ('P1','Producto 1',100,50,10,false),
      ('P2','Producto 2',200,80,5,false);`)
  await db.exec(archivo('fastlook_fase4_pausas_checkin.sql'))
}

// Preparación mínima para ejecutar el preflight sin instalar la fase 4:
// carga base + fases 1-3-stub + fix + reorganización (asistencia_pausas NO existe aún).
const prepararSinFase4 = async () => {
  db = new PGlite()
  await db.exec(archivo('tests/sql/esquema_base_prueba.sql'))
  await db.exec(archivo('fastlook_fase1_checkin.sql'))
  await db.exec(archivo('fastlook_fase2_asistencias_comisiones.sql'))
  await db.exec(FASE3_STUB)
  await db.exec(archivo('fastlook_fix_checkin_produccion.sql'))
  await db.exec(archivo('fastlook_reorganizacion_checkin_nomina.sql'))
  await db.exec(`
    insert into auth.users (id) values ('${KIKE}'),('${VEND}');
    insert into public.usuarios (id,correo,nombre,rol,activo) values
      ('${KIKE}','k@x','Kike','Admin',true),
      ('${VEND}','v@x','Vale','Vendedor',true);
    insert into public.configuracion_kikeadmin (id, usuario_id) values (true, '${KIKE}');`)
}

// db.exec devuelve un resultset por sentencia del script (BEGIN/CREATE/DO/SELECT/COMMIT).
// El SELECT de salida es el único con filas; filtramos por eso.
const filasDeScript = (resultados) => (resultados.filter((r) => r.rows && r.rows.length > 0).pop()?.rows ?? [])

test('preflight corre en primera instalación (sin asistencia_pausas) y devuelve 6 filas sin 42P01', { skip: omitir }, async () => {
  await prepararSinFase4()
  // Confirmar que la tabla aún no existe
  const antes = await uno(`select to_regclass('public.asistencia_pausas') as oid`)
  assert.equal(antes.oid, null, 'asistencia_pausas no debe existir en first install')
  // Ejecutar preflight completo. Si rompe por 42P01 este await lanza y el test falla.
  const resultados = await db.exec(archivo('consultas/preflight_pausas_checkin.sql'))
  const filas = filasDeScript(resultados)
  assert.equal(filas.length, 6, `esperadas 6 filas, llegaron ${filas.length}`)
  const porControl = Object.fromEntries(filas.map((f) => [f.control, f]))
  assert.equal(porControl['fase 1-3 + fix + reorg instalados'].ok, true)
  assert.equal(porControl['ninguna pausa huérfana apuntando a asistencia inexistente'].ok, true)
  assert.match(porControl['ninguna pausa huérfana apuntando a asistencia inexistente'].detalle, /primera instalaci/i)
  assert.equal(porControl['sin funciones con el mismo nombre y otra firma'].ok, true)
  assert.equal(porControl['(informativo) ya instalada (reinstalación)'].detalle, 'no')
  assert.equal(porControl['(informativo) empleados activos'].detalle, '2')
  assert.equal(porControl['(informativo) jornadas abiertas sin salida'].detalle, '0')
})

test('preflight corre en reinstalación (con asistencia_pausas) y mantiene las 6 filas', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  await rpc(`public.iniciar_pausa_empleado($1, 'huerfana-test')`, [VEND])
  const resultados = await db.exec(archivo('consultas/preflight_pausas_checkin.sql'))
  const filas = filasDeScript(resultados)
  assert.equal(filas.length, 6)
  const porControl = Object.fromEntries(filas.map((f) => [f.control, f]))
  assert.equal(porControl['fase 1-3 + fix + reorg instalados'].ok, true)
  assert.equal(porControl['ninguna pausa huérfana apuntando a asistencia inexistente'].ok, true)
  assert.equal(porControl['(informativo) ya instalada (reinstalación)'].detalle, 'sí')
  assert.equal(porControl['(informativo) jornadas abiertas sin salida'].detalle, '1')
})

test('verificación también funciona tras instalar (10 filas ok=true)', { skip: omitir }, async () => {
  await instalar()
  const resultados = await db.exec(archivo('consultas/verificacion_pausas_checkin.sql'))
  const filas = filasDeScript(resultados)
  assert.equal(filas.length, 10)
  const malas = filas.filter((f) => f.ok !== true)
  assert.deepEqual(malas, [], `filas fallidas: ${JSON.stringify(malas)}`)
})

test('fase 4 instala idempotente, con RLS, sin grants directos y con lock unificado en los 5 RPCs', { skip: omitir }, async () => {
  await instalar()
  // Segunda aplicación no debe fallar.
  await db.exec(archivo('fastlook_fase4_pausas_checkin.sql'))
  const t = await uno(`select relrowsecurity from pg_class where oid = 'public.asistencia_pausas'::regclass`)
  assert.equal(t.relrowsecurity, true)
  assert.equal(await contar(`information_schema.role_table_grants`, `table_name = 'asistencia_pausas' and grantee in ('anon','authenticated')`), 0)
  const idx = await contar(`pg_indexes`, `schemaname='public' and tablename='asistencia_pausas' and indexname='asistencia_pausa_unica_abierta'`)
  assert.equal(idx, 1)
  const rpcs = ['registrar_entrada_empleado', 'registrar_salida_empleado', 'iniciar_pausa_empleado', 'terminar_pausa_empleado', 'cerrar_jornada_abierta_admin']
  const defs = await q(`select proname, prosrc from pg_proc where pronamespace='public'::regnamespace and proname = any($1::text[])`, [rpcs])
  assert.equal(defs.length, 5)
  for (const f of defs) assert.match(f.prosrc, /hashtextextended\('checkin:'/, `${f.proname} no usa el lock unificado 'checkin:'+usuario_id`)
})

test('una sola pausa activa por jornada; reanudar sin pausa falla', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  const e = await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  assert.equal(e.ok, true)
  const p = await rpc(`public.iniciar_pausa_empleado($1, 'baño')`, [VEND])
  assert.equal(p.ok, true)
  await falla(rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND]), /PAUSA_YA_ACTIVA/)
  const r = await rpc(`public.terminar_pausa_empleado($1)`, [VEND])
  assert.equal(r.ok, true); assert.ok(new Date(r.fin) >= new Date(r.inicio))
  await falla(rpc(`public.terminar_pausa_empleado($1)`, [VEND]), /SIN_PAUSA_ACTIVA/)
})

test('flujo típico: dos pausas suman pausas_minutos en obtener_nomina_checkin', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  const e = await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  const p1 = await rpc(`public.iniciar_pausa_empleado($1, 'comida')`, [VEND])
  await rpc(`public.terminar_pausa_empleado($1)`, [VEND])
  // Fijar duraciones exactas para asserts predecibles: pausa 1 = 30 min, pausa 2 = 8 min.
  await db.query(`update public.asistencia_pausas set inicio = now() - interval '45 minutes', fin = now() - interval '15 minutes' where id=$1`, [p1.id])
  await db.query(`insert into public.asistencia_pausas (asistencia_id, inicio, fin, motivo, created_by) values ($1, now() - interval '10 minutes', now() - interval '2 minutes', 'baño', $2)`, [e.id, VEND])
  const hoy = await uno(`select (now() at time zone 'America/Mexico_City')::date d`)
  const n = await rpc(`public.obtener_nomina_checkin($1, $1)`, [hoy.d])
  const empleado = n.empleados.find((x) => x.id === VEND)
  assert.ok(empleado, 'empleado no aparece en nómina')
  assert.equal(empleado.jornada.pausas.length, 2)
  assert.ok(empleado.jornada.pausas_minutos >= 37 && empleado.jornada.pausas_minutos <= 40, `pausas_minutos=${empleado.jornada.pausas_minutos}`)
})

test('salida manual con pausa activa la cierra con cerrada_por_salida=true', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  await rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND])
  const sal = await rpc(`public.registrar_salida_empleado($1)`, [VEND])
  assert.equal(sal.pausas_cerradas_por_salida, 1)
  assert.equal(await contar(`public.asistencia_pausas`, `fin is null`), 0)
  assert.equal(await contar(`public.asistencia_pausas`, `cerrada_por_salida = true`), 1)
})

test('KIKEADMIN cierra jornada anterior con pausa activa; segundo cierre falla; jornadas sin pausas abiertas permanecen', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  const e = await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  const p = await rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND])
  // Jornada de ayer con pausa iniciada hace 2 horas.
  await db.query(`update public.asistencias set fecha = current_date - 1, entrada = now() - interval '14 hours' where id=$1`, [e.id])
  await db.query(`update public.asistencia_pausas set inicio = now() - interval '2 hours' where id=$1`, [p.id])
  // Jornada histórica distinta con pausa ya cerrada (no debe tocarse).
  const histAsist = (await uno(`insert into public.asistencias (usuario_id, fecha, entrada, salida, tarifa_normal, tarifa_extra, limite_horas_normales, created_by)
    values ($1, current_date - 5, now() - interval '5 days' - interval '8 hours', now() - interval '5 days', 35, 45, 8, $1) returning id`, [VEND])).id
  const histPausa = (await uno(`insert into public.asistencia_pausas (asistencia_id, inicio, fin, motivo, created_by, cerrada_por_salida)
    values ($1, now() - interval '5 days' - interval '4 hours', now() - interval '5 days' - interval '3 hours 30 minutes', 'histórica', $2, false) returning id, fin`, [histAsist, VEND]))
  await como(KIKE)
  const salida = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const r = await rpc(`public.cerrar_jornada_abierta_admin($1, $2::timestamptz, $3)`, [e.id, salida, 'cierre nocturno'])
  assert.equal(r.ok, true); assert.equal(r.pausas_cerradas_por_salida, 1)
  const [cerrada] = await q(`select fin, cerrada_por_salida from public.asistencia_pausas where id=$1`, [p.id])
  assert.equal(cerrada.cerrada_por_salida, true)
  assert.equal(new Date(cerrada.fin).getTime(), new Date(salida).getTime())
  assert.equal(await contar(`public.asistencias_correcciones`, `asistencia_id = $1`, [e.id]), 1)
  // Pausa histórica intocada.
  const [hist] = await q(`select fin, cerrada_por_salida from public.asistencia_pausas where id=$1`, [histPausa.id])
  assert.equal(hist.cerrada_por_salida, false)
  assert.equal(new Date(hist.fin).getTime(), new Date(histPausa.fin).getTime())
  // Segundo cierre sobre la misma asistencia falla (idempotencia).
  await falla(rpc(`public.cerrar_jornada_abierta_admin($1, $2::timestamptz, $3)`, [e.id, salida, 'repetido']), /ya fue cerrada/)
})

test('SOLO_PROPIA_O_KIKEADMIN y SIN_SESION; KIKEADMIN sí puede terminar pausa ajena', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  await rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND])
  await como(VND2)
  await falla(rpc(`public.terminar_pausa_empleado($1)`, [VEND]), /SOLO_PROPIA_O_KIKEADMIN/)
  await como(ADMX)
  await falla(rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND]), /SOLO_PROPIA_O_KIKEADMIN/)
  await como(null)
  await falla(rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND]), /SIN_SESION/)
  await como(KIKE)
  const r = await rpc(`public.terminar_pausa_empleado($1)`, [VEND])
  assert.equal(r.ok, true)
})

test('cierre administrativo anterior al inicio de una pausa es rechazado por el check de la tabla', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  const e = await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  const p = await rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND])
  await db.query(`update public.asistencias set fecha = current_date - 1, entrada = now() - interval '14 hours' where id=$1`, [e.id])
  await db.query(`update public.asistencia_pausas set inicio = now() - interval '2 hours' where id=$1`, [p.id])
  await como(KIKE)
  // salida 3 horas antes de la pausa: viola fin >= inicio del check de asistencia_pausas
  const salida = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString()
  await falla(rpc(`public.cerrar_jornada_abierta_admin($1, $2::timestamptz, $3)`, [e.id, salida, 'cierre inválido']), /asistencia_pausa_fin_posterior|violates check/i)
  // La jornada original sigue abierta (no se cerró) y no se registró corrección.
  const sigueAbierta = await uno(`select salida from public.asistencias where id=$1`, [e.id])
  assert.equal(sigueAbierta.salida, null)
  assert.equal(await contar(`public.asistencias_correcciones`, `asistencia_id=$1`, [e.id]), 0)
})

test('pausa abierta al cambiar de día queda bloqueada para el empleado; sólo KIKEADMIN puede cerrarla', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  const e = await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  const p = await rpc(`public.iniciar_pausa_empleado($1, 'madrugada')`, [VEND])
  // Simular que la jornada quedó abierta desde ayer (hora MX) con pausa activa.
  // -2 days garantiza cross-day MX sin importar la hora UTC del test. registrar_salida_empleado
  // y iniciar_pausa_empleado comparan (entrada at time zone MX)::date contra hoy MX.
  await db.query(`update public.asistencias set fecha = ((clock_timestamp() at time zone 'America/Mexico_City')::date - 2), entrada = clock_timestamp() - interval '2 days' where id=$1`, [e.id])
  await db.query(`update public.asistencia_pausas set inicio = clock_timestamp() - interval '3 hours' where id=$1`, [p.id])
  // Cerrar primero la pausa activa para probar el bloqueo de iniciar otra sobre jornada anterior
  await rpc(`public.terminar_pausa_empleado($1)`, [VEND])
  // Empleado no puede iniciar nueva pausa en la jornada anterior
  await falla(rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND]), /JORNADA_ANTERIOR_REQUIERE_REVISION/)
  // Empleado no puede cerrar la jornada anterior con salida manual
  await falla(rpc(`public.registrar_salida_empleado($1)`, [VEND]), /JORNADA_ANTERIOR_REQUIERE_REVISION/)
  // KIKEADMIN cierra la jornada: la pausa ya reanudada queda intacta (cerrada_por_salida=false)
  await como(KIKE)
  const salida = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const cierre = await rpc(`public.cerrar_jornada_abierta_admin($1, $2::timestamptz, $3)`, [e.id, salida, 'cierre nocturno con pausa ya reanudada'])
  assert.equal(cierre.pausas_cerradas_por_salida, 0)
  const [pausa] = await q(`select cerrada_por_salida from public.asistencia_pausas where id=$1`, [p.id])
  assert.equal(pausa.cerrada_por_salida, false)
})

test('obtener_nomina_checkin reporta pausas_minutos creciente durante una pausa activa', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  const e = await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  const p = await rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND])
  await db.query(`update public.asistencia_pausas set inicio = now() - interval '10 minutes' where id=$1`, [p.id])
  const hoy = (await uno(`select (now() at time zone 'America/Mexico_City')::date d`)).d
  const n = await rpc(`public.obtener_nomina_checkin($1, $1)`, [hoy])
  const empleado = n.empleados.find((x) => x.id === VEND)
  assert.ok(empleado)
  assert.equal(empleado.jornada.pausas.length, 1)
  assert.equal(empleado.jornada.pausas[0].fin, null)
  assert.ok(empleado.jornada.pausas_minutos >= 9 && empleado.jornada.pausas_minutos <= 11, `pausas_minutos=${empleado.jornada.pausas_minutos}`)
})

test('rollback sin confirmación preserva la tabla; con BORRAR_PAUSAS la elimina', { skip: omitir }, async () => {
  await instalar()
  await como(VEND)
  await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  await rpc(`public.iniciar_pausa_empleado($1, 'motivo histórico')`, [VEND])
  await rpc(`public.terminar_pausa_empleado($1)`, [VEND])
  const pausasAntes = await contar(`public.asistencia_pausas`)
  assert.equal(pausasAntes, 1)
  // Rollback por defecto: funciones viejas restauradas, tabla preservada.
  await db.exec(archivo('fastlook_fase4_pausas_checkin_rollback.sql'))
  assert.equal(await contar(`public.asistencia_pausas`), pausasAntes, 'tabla no debe borrarse sin confirmación')
  const procs = await q(`select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('iniciar_pausa_empleado','terminar_pausa_empleado')`)
  assert.equal(procs.length, 0, 'los RPCs nuevos deben eliminarse')
  const entradaSrc = (await uno(`select prosrc from pg_proc where proname = 'registrar_entrada_empleado' and pronamespace = 'public'::regnamespace`)).prosrc
  assert.doesNotMatch(entradaSrc, /hashtextextended\('checkin:'/, 'entrada vuelve al lock hashtext original')
  assert.match(entradaSrc, /pg_catalog\.hashtext\(p_usuario_id::text\)/)
  // Segunda ejecución con confirmación: borra la tabla.
  await db.exec(`set fastlook.confirmar_borrado_pausas = 'BORRAR_PAUSAS'`)
  await db.exec(archivo('fastlook_fase4_pausas_checkin_rollback.sql'))
  const tabla = await contar(`information_schema.tables`, `table_schema='public' and table_name='asistencia_pausas'`)
  assert.equal(tabla, 0, 'tabla debe eliminarse tras confirmación explícita')
})

test('pausas no afectan productos, stock, trabajos_mecanicos ni configuracion_comisiones', { skip: omitir }, async () => {
  await instalar()
  const antes = await uno(`select
    (select count(*) from public.productos) productos,
    (select sum(stock) from public.productos) stock,
    (select count(*) from public.trabajos_mecanicos) trabajos,
    (select porcentaje from public.configuracion_comisiones where id = true) porcentaje`)
  await como(VEND)
  await rpc(`public.registrar_entrada_empleado($1)`, [VEND])
  await rpc(`public.iniciar_pausa_empleado($1, 'test')`, [VEND])
  await rpc(`public.terminar_pausa_empleado($1)`, [VEND])
  await rpc(`public.iniciar_pausa_empleado($1, null)`, [VEND])
  await rpc(`public.registrar_salida_empleado($1)`, [VEND])
  const desp = await uno(`select
    (select count(*) from public.productos) productos,
    (select sum(stock) from public.productos) stock,
    (select count(*) from public.trabajos_mecanicos) trabajos,
    (select porcentaje from public.configuracion_comisiones where id = true) porcentaje`)
  assert.deepEqual(desp, antes)
})
