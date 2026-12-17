import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
// @ts-expect-error Node ejecuta TypeScript nativo y requiere la extensión explícita.
import { accionDisponible, calcularComisionManoObra, calcularJornada, calcularJornadaConPausas, crearContenidoQrCheckIn, finSeguroJornadaAbierta, mensajeErrorCheckIn, operacionConfirmada, resolverQrCheckIn, resumirNominaEmpleado, resumirPanelCheckIn, resumirPausas, totalPagoEstimado, validarPanelCheckIn } from '../utils/checkin.ts'
import type { EmpleadoCheckIn, PausaCheckIn } from '../types/checkin'

const inicio = '2026-09-10T15:00:00.000Z'
const calcularHoras = (horas: number) => calcularJornada(inicio, new Date(new Date(inicio).getTime() + horas * 3_600_000))

test('8h exactas: 8 normales, 0 extra y $280', () => { const r = calcularHoras(8); assert.equal(r.minutosNormales, 480); assert.equal(r.minutosExtra, 0); assert.equal(r.pagoTotalCentavos, 28000) })
test('10h generan $370', () => assert.equal(calcularHoras(10).pagoTotalCentavos, 37000))
test('8h30 generan $302.50 sin redondear a horas completas', () => { const r = calcularHoras(8.5); assert.equal(r.minutosExtra, 30); assert.equal(r.pagoTotalCentavos, 30250) })
test('4h generan $140', () => assert.equal(calcularHoras(4).pagoTotalCentavos, 14000))
test('rechaza salida anterior a entrada', () => assert.throws(() => calcularJornada(new Date(10), new Date(9))))
test('una entrada recién creada no rompe el render si el reloj del servidor va adelante', () => { const entradaFutura = '2026-09-10T15:00:05.000Z'; const ahoraAnterior = new Date('2026-09-10T15:00:00.000Z'); assert.equal(finSeguroJornadaAbierta(entradaFutura, ahoraAnterior).toISOString(), entradaFutura); assert.doesNotThrow(() => calcularJornada(entradaFutura, finSeguroJornadaAbierta(entradaFutura, ahoraAnterior))) })
test('QR válido identifica UUID y QR inválido se rechaza', () => { const id = '550e8400-e29b-41d4-a716-446655440000'; assert.equal(resolverQrCheckIn(crearContenidoQrCheckIn(id)), id); assert.equal(resolverQrCheckIn('FASTLOOK-CHECKIN:Kike'), null) })
test('la acción disponible evita entrada y salida duplicadas en cliente', () => { assert.equal(accionDisponible(null), 'entrada'); assert.equal(accionDisponible({ id: '1', fecha: '2026-09-10', entrada: inicio, salida: null, tarifa_normal: 35, tarifa_extra: 45, limite_horas_normales: 8 }), 'salida'); assert.equal(accionDisponible({ id: '1', fecha: '2026-09-10', entrada: inicio, salida: inicio, tarifa_normal: 35, tarifa_extra: 45, limite_horas_normales: 8 }), null) })
test('resumen suma jornadas e historial correctamente', () => { const empleados: EmpleadoCheckIn[] = [{ id: '1', nombre: 'A', rol: 'Vendedor', activo: true, jornada: { id: 'j1', fecha: '2026-09-10', entrada: inicio, salida: new Date(new Date(inicio).getTime() + 10 * 3_600_000).toISOString(), tarifa_normal: 35, tarifa_extra: 45, limite_horas_normales: 8 } }]; const r = resumirPanelCheckIn(empleados); assert.deepEqual(r, { registrados: 1, trabajando: 0, cerradas: 1, minutosNormales: 480, minutosExtra: 120, pagoCentavos: 37000 }) })
test('una jornada anterior abierta no infla el resumen del día', () => { const empleados: EmpleadoCheckIn[] = [{ id: '1', nombre: 'Brandon', rol: 'Vendedor', activo: true, jornada: { id: 'vieja', fecha: '2026-09-09', entrada: inicio, salida: null, tarifa_normal: 35, tarifa_extra: 45, limite_horas_normales: 8, es_anterior: true } }]; assert.deepEqual(resumirPanelCheckIn(empleados), { registrados: 0, trabajando: 0, cerradas: 0, minutosNormales: 0, minutosExtra: 0, pagoCentavos: 0 }) })
test('valida datos del panel antes de renderizarlos', () => { assert.throws(() => validarPanelCheckIn([{ id: '1', nombre: 'A', rol: 'Vendedor', activo: true, jornada: { entrada: 'inválida' } }])); assert.deepEqual(validarPanelCheckIn([]), []) })
test('reconciliación distingue una entrada confirmada de una jornada anterior', () => { const base: EmpleadoCheckIn = { id: '1', nombre: 'A', rol: 'Vendedor', activo: true, jornada: { id: 'j', fecha: '2026-09-10', entrada: inicio, salida: null, tarifa_normal: 35, tarifa_extra: 45, limite_horas_normales: 8 } }; assert.equal(operacionConfirmada('entrada', base), true); assert.equal(operacionConfirmada('entrada', { ...base, jornada: { ...base.jornada!, es_anterior: true } }), false); assert.equal(operacionConfirmada('salida', base), false) })
test('mensajes de RPC no exponen errores crudos comunes', () => { assert.match(mensajeErrorCheckIn({ message: 'Failed to fetch' }), /comprobará/); assert.match(mensajeErrorCheckIn({ message: '42501 JWT' }), /sesión/) })
test('comisión inicial aplica 60% sólo al importe de mano de obra', () => { assert.equal(calcularComisionManoObra(1000), 600); assert.equal(calcularComisionManoObra(125.50), 75.30) })
test('cambiar porcentaje sólo cambia cálculos futuros', () => { assert.equal(calcularComisionManoObra(1000, 60), 600); assert.equal(calcularComisionManoObra(1000, 55), 550) })
test('rechaza importes negativos y porcentajes fuera de rango', () => { assert.throws(() => calcularComisionManoObra(-1)); assert.throws(() => calcularComisionManoObra(10, 101)) })
test('total estimado distingue salario por horas y comisiones pendientes', () => { assert.equal(totalPagoEstimado(280, 600), 880) })

const sql = readFileSync(new URL('../fastlook_fase1_checkin.sql', import.meta.url), 'utf8')
test('SQL rechaza usuario inactivo y limita operación a Admin', () => { assert.match(sql, /u\.activo = true and u\.rol = 'Admin'/) })
test('SQL rechaza salida sin entrada', () => { assert.match(sql, /No existe una entrada para cerrar hoy/) })
test('SQL rechaza entrada duplicada', () => { assert.match(sql, /ya tiene una jornada registrada hoy/) })
test('SQL rechaza salida duplicada', () => { assert.match(sql, /La salida ya fue registrada/) })
test('Vendedor no recibe privilegios de escritura directa', () => { assert.match(sql, /revoke all on table public\.asistencias from anon, authenticated/) })
test('Admin opera mediante autoridad SECURITY DEFINER', () => { assert.match(sql, /registrar_entrada_empleado[\s\S]*security definer/) })
test('timezone comercial se resuelve en America\/Mexico_City', () => { assert.match(sql, /America\/Mexico_City/) })
test('SQL serializa concurrencia para impedir doble toque', () => { assert.match(sql, /pg_advisory_xact_lock/) })

const fase2 = readFileSync(new URL('../fastlook_fase2_asistencias_comisiones.sql', import.meta.url), 'utf8')
test('panel consulta jornadas abiertas aunque sean de un día anterior', () => { assert.match(fase2, /asistencia\.fecha = v_fecha or asistencia\.salida is null/); assert.match(fase2, /es_anterior/) })
test('entrada consulta y bloquea una jornada abierta antes del insert', () => { assert.match(fase2, /where a\.usuario_id = p_usuario_id and a\.salida is null[\s\S]*JORNADA_ABIERTA_EXISTENTE[\s\S]*insert into public\.asistencias/) })
test('cierre antiguo exige confirmación y deja auditoría', () => { assert.match(fase2, /cerrar_jornada_abierta_admin/); assert.match(fase2, /insert into public\.asistencias_correcciones/); assert.match(fase2, /p_salida > clock_timestamp\(\)/) })
test('trabajos guardan snapshot de porcentaje y sólo importe de mano de obra', () => { assert.match(fase2, /porcentaje_aplicado/); assert.match(fase2, /importe_mano_obra/); assert.doesNotMatch(fase2, /refaccion_id|producto_id|accesorio_id/) })
test('idempotencia evita trabajos duplicados', () => { assert.match(fase2, /idempotency_key uuid not null unique/); assert.match(fase2, /exception when unique_violation/) })
test('comisión pagada no puede volver a pendiente ni pagarse dos veces', () => { assert.match(fase2, /v_anterior\.estado = 'Pagada' and p_estado = 'Pendiente'/); assert.match(fase2, /coalesce\(pagada_at, clock_timestamp\(\)\)/) })

const correccionProduccion = readFileSync(new URL('../fastlook_fix_checkin_produccion.sql', import.meta.url), 'utf8')
test('RPC de entrada es idempotente y preserva históricos', () => { assert.match(correccionProduccion, /'idempotente', true/); assert.match(correccionProduccion, /JORNADA_ABIERTA_EXISTENTE/); assert.doesNotMatch(correccionProduccion, /delete\s+from|truncate/i) })

// ------------------------------------------------------------------
// Pausas no remuneradas (fase 4): reglas de cálculo comprometidas con el dueño.
// Se descuentan las pausas del total bruto antes del cap de horas normales.
// ------------------------------------------------------------------

const h = (horas: number) => new Date(new Date(inicio).getTime() + horas * 3_600_000).toISOString()
const pausa = (idx: number, iniHoras: number, finHoras: number | null, motivo: string | null = null, cerradaPorSalida = false): PausaCheckIn =>
  ({ id: `p${idx}`, inicio: h(iniHoras), fin: finHoras === null ? null : h(finHoras), motivo, cerrada_por_salida: cerradaPorSalida })

test('sin pausas calcularJornadaConPausas iguala a calcularJornada', () => {
  const salida = h(8)
  const bruto = calcularJornada(inicio, salida)
  const c = calcularJornadaConPausas(inicio, salida, [])
  assert.equal(c.minutosNormales, bruto.minutosNormales)
  assert.equal(c.minutosExtra, bruto.minutosExtra)
  assert.equal(c.pagoTotalCentavos, bruto.pagoTotalCentavos)
  assert.equal(c.minutosPausados, 0)
  assert.equal(c.minutosEfectivos, bruto.minutosTrabajados)
})

test('canónico del dueño: 10h brutas, 1h pausa = 9h efectivas = 8 normales + 1 extra = $280 + $45', () => {
  const r = calcularJornadaConPausas(inicio, h(10), [pausa(1, 4, 5, 'comida')])
  assert.equal(r.minutosBrutos, 600)
  assert.equal(r.minutosPausados, 60)
  assert.equal(r.minutosEfectivos, 540)
  assert.equal(r.minutosNormales, 480)
  assert.equal(r.minutosExtra, 60)
  assert.equal(r.pagoNormalCentavos, 28000)
  assert.equal(r.pagoExtraCentavos, 4500)
  assert.equal(r.pagoTotalCentavos, 32500)
})

test('8h brutas y 30min pausa: 7h30 efectivas, sólo normales (no genera extras ficticias)', () => {
  const r = calcularJornadaConPausas(inicio, h(8), [pausa(1, 3, 3.5)])
  assert.equal(r.minutosEfectivos, 450)
  assert.equal(r.minutosNormales, 450)
  assert.equal(r.minutosExtra, 0)
  assert.equal(r.pagoTotalCentavos, Math.round((450 * 3500) / 60))
})

test('9h brutas y 30min pausa: 8h30 efectivas, extras bajan a 30min', () => {
  const r = calcularJornadaConPausas(inicio, h(9), [pausa(1, 2, 2.5)])
  assert.equal(r.minutosEfectivos, 510)
  assert.equal(r.minutosNormales, 480)
  assert.equal(r.minutosExtra, 30)
})

test('10h30 brutas y 2h30 pausa: 8h efectivas, extras 0 (dos pausas suman igual que una)', () => {
  const r = calcularJornadaConPausas(inicio, h(10.5), [pausa(1, 2, 3), pausa(2, 5, 6.5)])
  assert.equal(r.minutosEfectivos, 480)
  assert.equal(r.minutosExtra, 0)
})

test('múltiples pausas suman independientemente del momento', () => {
  const dos = calcularJornadaConPausas(inicio, h(8), [pausa(1, 1, 1 + 20/60), pausa(2, 5, 5 + 40/60)])
  const una = calcularJornadaConPausas(inicio, h(8), [pausa(1, 3, 4)])
  assert.equal(dos.minutosPausados, 60)
  assert.equal(una.minutosPausados, 60)
  assert.equal(dos.minutosEfectivos, una.minutosEfectivos)
})

test('pausa activa se proyecta con finSeguroJornadaAbierta', () => {
  const ahora = new Date(h(6))
  const r = resumirPausas([pausa(1, 2, null)], ahora)
  assert.equal(r.minutosPausados, 240)
  assert.ok(r.pausaActiva)
  assert.equal(r.pausaActiva!.id, 'p1')
})

test('pausa que supera la jornada resulta en 0 min efectivos, sin pago negativo', () => {
  const r = calcularJornadaConPausas(inicio, h(2), [pausa(1, 0, 3)])
  assert.equal(r.minutosEfectivos, 0)
  assert.equal(r.pagoTotalCentavos, 0)
  assert.equal(r.minutosExtra, 0)
})

test('resumirNominaEmpleado sin pausas iguala al cálculo previo (histórico intacto)', () => {
  const jornada = { id: 'j', fecha: '2026-09-10', entrada: inicio, salida: h(10), tarifa_normal: 35, tarifa_extra: 45, limite_horas_normales: 8 }
  const r = resumirNominaEmpleado([jornada], [])
  assert.equal(r.minutosPausados, 0)
  assert.equal(r.pagoNormalCentavos, 28000)
  assert.equal(r.pagoExtraCentavos, 9000)
})

test('resumirNominaEmpleado con pausas aplica el descuento (10h-1h = 8n+1e)', () => {
  const jornada = { id: 'j', fecha: '2026-09-10', entrada: inicio, salida: h(10), tarifa_normal: 35, tarifa_extra: 45, limite_horas_normales: 8, pausas: [pausa(1, 4, 5)] }
  const r = resumirNominaEmpleado([jornada], [])
  assert.equal(r.minutosPausados, 60)
  assert.equal(r.minutosNormales, 480)
  assert.equal(r.minutosExtra, 60)
  assert.equal(r.pagoNormalCentavos, 28000)
  assert.equal(r.pagoExtraCentavos, 4500)
})

const fase4 = readFileSync(new URL('../fastlook_fase4_pausas_checkin.sql', import.meta.url), 'utf8')
test('fase 4 usa lock unificado en entrada, salida, pausa, reanudar y cierre administrativo', () => {
  const ocurrencias = fase4.match(/hashtextextended\('checkin:'/g) ?? []
  assert.ok(ocurrencias.length >= 5, `lock unificado aparece ${ocurrencias.length} veces, se esperaban al menos 5`)
})
test('fase 4 cierra pausas activas tanto en salida manual como en cierre administrativo', () => {
  assert.match(fase4, /registrar_salida_empleado[\s\S]*update public\.asistencia_pausas[\s\S]*cerrada_por_salida = true/)
  assert.match(fase4, /cerrar_jornada_abierta_admin[\s\S]*update public\.asistencia_pausas[\s\S]*cerrada_por_salida = true/)
})
test('fase 4 declara pausas no remuneradas y preserva índice parcial único', () => {
  assert.match(fase4, /asistencia_pausa_unica_abierta/)
  assert.match(fase4, /where fin is null/)
  assert.match(fase4, /PAUSA_YA_ACTIVA/)
  assert.match(fase4, /SIN_PAUSA_ACTIVA/)
  assert.match(fase4, /SOLO_PROPIA_O_KIKEADMIN/)
})
