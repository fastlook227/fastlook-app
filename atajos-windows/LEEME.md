# FAST LOOK · Atajos globales de Windows

| Atajo | Qué hace |
|---|---|
| Ctrl + Alt + V | Abre Generar venta |
| Ctrl + Alt + B | Abre Generar venta con el cursor en el buscador (listo para escribir o escanear) |
| Ctrl + Alt + C | Abre el carrito activo |
| Ctrl + Alt + Enter | Abre el cobro del carrito activo **sin cobrar**: en Efectivo, la captura del importe recibido; con otro método, el carrito con «Cobrar» resaltado. El cobro siempre lo confirmas tú. |

Funcionan desde cualquier ventana, con FAST LOOK minimizado o cerrado. Si FAST LOOK está cerrado lo abre en su propia ventana con tu sesión de Chrome; si la sesión expiró, primero pide acceso y la acción se ejecuta al entrar.

Requisitos: el despliegue de FAST LOOK que incluye `utils/atajosGlobales.ts`. Sin él, la ventana se activa pero no cambia de pantalla.

## Instalación en la PC del negocio (una vez)

1. Instala **AutoHotkey v2** desde https://www.autohotkey.com (botón «Download v2.0», opciones por defecto).
2. Copia la carpeta `atajos-windows` a la PC (por ejemplo al Escritorio).
3. Doble clic en `instalar.cmd` y escribe la dirección de FAST LOOK cuando la pida (la misma de Chrome, `https://…vercel.app`).
4. Aparece el ícono **H** junto al reloj: los atajos ya están activos y arrancarán solos cada vez que inicies sesión en Windows.
5. Usa el nuevo acceso **FAST LOOK** del Escritorio para abrir la app. Abre una ventana propia, sin barra de direcciones, y así los atajos siempre la encuentran.

Recomendación: no tengas FAST LOOK abierto también como pestaña en otra ventana de Chrome. Si la pestaña no está al frente, Windows no la ve, y el atajo abriría otra ventana. Dos ventanas de FAST LOOK pueden pisarse los carritos pendientes.

## Desactivar o cambiar

- **Pausar:** clic derecho en el ícono H → «Atajos activos» (se recuerda al reiniciar).
- **Cambiar teclas o excepciones:** clic derecho → «Abrir configuración». Guarda y elige «Recargar». Dejar un atajo vacío lo desactiva.
- **Quitar por completo:** doble clic en `desinstalar.cmd`.

## Conflictos conocidos

| Combinación | Quién más la usa | Qué hace el script |
|---|---|---|
| Ctrl + Alt + V | Excel/Word: Pegado especial | Pasa intacta en Excel y Word (`PasarEn`) |
| Ctrl + Alt + C | Word: símbolo © | Pasa intacta en Word |
| Ctrl + Alt + B / Enter | Ninguno común en Windows ni Chrome | — |
| AltGr (teclado latino/español) | AltGr = Ctrl + Alt; AltGr + V/B/C/Enter no escribe ningún carácter | Sin conflicto |
| Accesos directos de Windows con Ctrl + Alt + letra | Un `.lnk` con «Tecla de método abreviado» | El script tiene prioridad; cambia la tecla en la configuración si hace falta |

Si otra aplicación del negocio usa alguna, cambia la tecla en `[Atajos]`. Alternativas sin conflicto: `^!F9`, `^!F10`, `^!F11`, `^!F8`. Evita `^!F12`, que lo usa el panel de gráficos Intel.

## Seguridad

- El script no usa contraseñas, tokens, Supabase ni la red. Sólo activa la ventana y le manda una tecla interna (F13–F16) que los teclados normales no tienen.
- Nunca escribe letras ni Enter en la página, nunca cobra y no crea, borra ni duplica carritos.
- Dentro de FAST LOOK, los atajos se ignoran mientras:
  - se guarda una venta;
  - está abierta la captura de efectivo;
  - se muestra el ticket recién registrado;
  - dictas un importe con Shift.
- El dictado con Shift no cambia: los atajos usan Ctrl + Alt y el dictado ignora cualquier combinación con Ctrl o Alt.

## Prueba en la PC (5 minutos, sin cobrar)

Con un artículo en el carrito:

1. **Chrome al frente:** Ctrl + Alt + V → Generar venta. Ctrl + Alt + B → cursor en el buscador; escanea una etiqueta y debe agregarse.
2. **FAST LOOK minimizado:** Ctrl + Alt + C → se restaura con el carrito abierto.
3. **Otra aplicación al frente** (Bloc de notas): Ctrl + Alt + Enter → FAST LOOK al frente con la captura de efectivo o «Cobrar» resaltado. Cierra con Escape: **no** debe registrarse ninguna venta.
4. **FAST LOOK cerrado:** Ctrl + Alt + B → abre la ventana de FAST LOOK y, al cargar, el buscador queda enfocado.
5. **Excel abierto:** Ctrl + Alt + V debe abrir Pegado especial de Excel y no FAST LOOK.
6. Repite el paso 1 con los atajos pausados desde el ícono H: no debe pasar nada.
