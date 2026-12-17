# Check In · Pausas no remuneradas (fase 4)

## Qué agrega

- Tabla `public.asistencia_pausas` (un registro por pausa de una jornada; pausa única activa por
  jornada gracias al índice parcial `asistencia_pausa_unica_abierta`).
- RPCs nuevos: `iniciar_pausa_empleado(p_usuario_id, p_motivo)` y
  `terminar_pausa_empleado(p_usuario_id)`.
- Reemplazo in-place con **lock unificado**
  `pg_advisory_xact_lock(hashtextextended('checkin:' || p_usuario_id::text, 0))` para:
  `registrar_entrada_empleado`, `registrar_salida_empleado`,
  `cerrar_jornada_abierta_admin` y `obtener_nomina_checkin`. Las cinco operaciones de un
  empleado se serializan entre sí: no hay ventana para que una pausa abra mientras la salida
  está en vuelo.
- `registrar_salida_empleado` y `cerrar_jornada_abierta_admin` cierran cualquier pausa activa
  con `fin = <hora de salida>` y `cerrada_por_salida = true` dentro de la misma transacción.
- `obtener_nomina_checkin` adjunta a cada jornada `pausas` y `pausas_minutos` para que la UI y
  `utils/checkin.ts` descuenten correctamente.

## Regla de nómina

Las pausas **no son remuneradas**. Se descuentan del tiempo bruto antes del cap de horas
normales. Sólo cuenta la duración acumulada, no el momento del día en que ocurrió la pausa.

```
minutosEfectivos  = max(0, minutosBrutos - minutosPausados)
minutosNormales   = min(minutosEfectivos, limite_horas_normales * 60)   // 480 min = 8 h
minutosExtra      = max(minutosEfectivos - limite_horas_normales * 60, 0)
```

### Ejemplos canónicos

| Jornada bruta | Pausas | Efectivas | Normales | Extras |
|---|---|---|---|---|
| 10 h         | 1 h    | 9 h       | 8 h      | 1 h    |
| 8 h          | 30 min | 7 h 30    | 7 h 30   | 0      |
| 9 h          | 30 min | 8 h 30    | 8 h      | 30 min |
| 10 h 30      | 2 h 30 | 8 h       | 8 h      | 0      |

Jornadas sin pausas conservan exactamente el mismo cálculo que antes de esta fase
(histórico intacto).

## Instalación (Supabase SQL Editor)

Requiere que ya estén instaladas las fases 1 → 2 → 3 → fix → reorg.

1. Preflight (lectura): `consultas/preflight_pausas_checkin.sql`. Verifica dependencias, que no
   existen pausas huérfanas y cuenta jornadas abiertas/administradores activos. No modifica
   nada.
2. Migración: `fastlook_fase4_pausas_checkin.sql`. Es repetible (todas las operaciones usan
   `if not exists`/`create or replace`); si falla la primera aplicación se puede ejecutar de
   nuevo sin riesgo.
3. Verificación: `consultas/verificacion_pausas_checkin.sql`. Confirma tabla con RLS activa y
   sin grants directos, 2 RPCs `security definer`, índice parcial único, lock unificado en los
   5 RPCs y que una sola pausa abierta coexiste por asistencia.

## Rollback

`fastlook_fase4_pausas_checkin_rollback.sql` restaura las versiones anteriores de los 4 RPCs
reemplazados y elimina los 2 nuevos. La tabla `asistencia_pausas` **no** se borra por defecto;
para eliminarla requiere `set fastlook.confirmar_borrado_pausas = 'BORRAR_PAUSAS';` antes de
ejecutar el rollback. `asistencias` y `asistencias_correcciones` permanecen intactas.

## Concurrencia y cierre seguro

- Índice parcial `asistencia_pausa_unica_abierta` garantiza a nivel de base de datos que no
  pueden existir dos pausas abiertas simultáneas sobre la misma asistencia.
- Si un empleado intenta registrar salida mientras tiene pausa activa, el RPC cierra la pausa
  con `cerrada_por_salida = true`, preservando la duración exacta (no se infla el tiempo
  trabajado).
- El cierre administrativo (KIKEADMIN) hace lo mismo con `p_salida`: la pausa huérfana queda
  cerrada en esa hora y `asistencias_correcciones` registra el motivo administrativo.
- Entrada, salida, pausa, reanudar y cierre administrativo toman el **mismo** advisory lock
  por empleado; las 5 operaciones son totalmente serializadas por jornada.

## UI

En `components/checkin/CheckInNomina.tsx` se añadieron:

- Modal de confirmación `ConfirmarAccionCheckin` para entrada, salida, pausa, reanudar y
  «Reanudar y registrar salida».
- Botones «Pausar jornada» / «Reanudar jornada» con visibilidad mutuamente excluyente.
- Lista «Pausas de hoy (n, tiempo acumulado)» con cada par inicio/fin y el badge
  «Cerrada al salir» cuando aplica.
- Tarjeta de resumen destacada «Horas efectivas pagadas» y renglón «Total pausas del periodo»
  en el panel KIKEADMIN.

## Restricciones preservadas

- El empleado sólo puede iniciar/terminar **sus propias** pausas. KIKEADMIN puede operar las
  ajenas (paridad con entrada/salida); no se amplían permisos para editar pausas
  individualmente fuera de esa vía.
- No se modifican productos, costos, existencias, asignaciones del mapa 3D, ventas, Inteligencia
  FAST LOOK, ni se cambian los porcentajes de comisión mecánica ni su cálculo.
