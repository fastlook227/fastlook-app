// Fija o cambia la contraseña del botón de ojo (costos de proveedor). Requiere fastlook_costos_proveedor_protegidos.sql y que el
// dueño haya autorizado a este Admin desde el SQL Editor en los últimos 10 minutos:
//   select public.autorizar_contrasena_costos_proveedor('<correo del Admin>');
// Uso (PowerShell, variables sólo en la sesión actual):
//   $env:SUPABASE_URL="https://<ref>.supabase.co"; $env:SUPABASE_ANON_KEY="<anon/publishable>"; $env:FASTLOOK_EMAIL="<correo Admin>"
//   $env:FASTLOOK_PASSWORD="<contraseña de la cuenta>"; node scripts/configurar-contrasena-costos.mjs
// La contraseña de costos se teclea oculta y sólo viaja a Supabase, que guarda un hash bcrypt. Nunca se imprime ni se escribe
// a disco. Nunca uses la service role key.
import { createInterface } from 'node:readline'

const falta = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'FASTLOOK_EMAIL', 'FASTLOOK_PASSWORD'].filter((k) => !process.env[k]?.trim())
if (falta.length) { console.error(`Faltan variables de entorno: ${falta.join(', ')}`); process.exit(1) }
const url = process.env.SUPABASE_URL.trim().replace(/\/$/, ''), clave = process.env.SUPABASE_ANON_KEY.trim()
if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)) { console.error('SUPABASE_URL debe ser exactamente https://<ref>.supabase.co'); process.exit(1) }
let rol = clave.startsWith('sb_publishable_') ? 'anon' : null
try { rol ??= JSON.parse(Buffer.from(clave.split('.')[1], 'base64url').toString('utf8')).role } catch { /* no es JWT */ }
if (rol !== 'anon') { console.error('SUPABASE_ANON_KEY debe ser la clave pública (anon/publishable), nunca service_role ni sb_secret_.'); process.exit(1) }

// Una sola interfaz para ambas preguntas; sólo se imprime la pregunta, nunca lo tecleado.
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) })
let pregunta = ''
rl._writeToOutput = (texto) => { if (pregunta && texto.includes(pregunta)) process.stdout.write(pregunta) }
const lineas = rl[Symbol.asyncIterator]()
const pedir = async (texto) => { pregunta = texto; process.stdout.write(texto); const { value } = await lineas.next(); process.stdout.write('\n'); return String(value ?? '') }
const nueva = await pedir('Nueva contraseña para ver costos (12+ caracteres): ')
const repetida = await pedir('Repítela: ')
rl.close()
if (nueva.length < 12 || nueva.length > 200) { console.error('Usa entre 12 y 200 caracteres.'); process.exit(1) }
if (nueva !== repetida) { console.error('No coinciden.'); process.exit(1) }

const { createClient } = await import('@supabase/supabase-js')
const supabase = createClient(url, clave, { auth: { persistSession: false, autoRefreshToken: false } })
try {
  const { error: errorSesion } = await supabase.auth.signInWithPassword({ email: process.env.FASTLOOK_EMAIL.trim(), password: process.env.FASTLOOK_PASSWORD })
  if (errorSesion) throw new Error(`No fue posible iniciar sesión: ${errorSesion.message}`)
  const { error } = await supabase.rpc('configurar_contrasena_costos_proveedor', { p_nueva: nueva })
  if (error) throw new Error(error.message)
  console.log('Contraseña de costos configurada. Los permisos abiertos se cerraron. Limpia la terminal (Clear-Host).')
} catch (e) { console.error(`ERROR: ${e.message}`); process.exitCode = 1 }
finally { await supabase.auth.signOut().catch(() => {}) }
