# FAST LOOK Vision · Plan

Fecha: 2026-12-29 · rama `main`, sin commits.

## Auditoría previa (Fase 0)

Ya existente y suficiente para «escanear → producto → ubicación»:

- **Escáner de códigos de barras** — [components/codigos-barras/ScannerCodigoBarras.tsx](../components/codigos-barras/ScannerCodigoBarras.tsx). BarcodeDetector nativo con fallback ZXing, selector de cámara, modo continuo.
- **Escáner por foto (barras + OCR local)** — [components/escaner/BotonEscanerFoto.tsx](../components/escaner/BotonEscanerFoto.tsx). Procesa la imagen en el dispositivo vía [utils/lectorFoto](../utils/lectorFoto.ts), extrae claves con [utils/escaneoClaves](../utils/escaneoClaves.ts) y resuelve contra inventario y catálogo de proveedores vía [utils/catalogoVenta](../utils/catalogoVenta.ts). Devuelve el valor elegido por `onElegir`.
- **Búsqueda con priorización exacta** — [utils/ubicaciones.ts:72](../utils/ubicaciones.ts#L72) `buscarProductos` ya da 100 puntos a coincidencia exacta de `codigo` o `codigo_barras`.
- **Panel de localización** — [components/ubicaciones/LocalizacionFastLook.tsx](../components/ubicaciones/LocalizacionFastLook.tsx) pinta tarjeta con foto, código, precio, stock y todas las asignaciones (principal + otras), con botón «Ver en mapa» y tabs para asignar lugar.
- **Mapa 2D/3D** — [components/mapa3d/MapaFastLook.tsx](../components/mapa3d/MapaFastLook.tsx) y [components/mapa3d/PlanoMapa2D.tsx](../components/mapa3d/PlanoMapa2D.tsx).
- **Asignar ubicación con permisos** — [components/ubicaciones/AsignarPorCompartimento.tsx](../components/ubicaciones/AsignarPorCompartimento.tsx), guardia `panel.puede_asignar`.

**Lo que NO hay y la misión pedía:**

1. En la pestaña «Buscar producto» no había botones de escanear ni de foto; sólo texto. (Hueco real.)
2. No hay IA de visión (vision model) ni OCR en nube. Hay OCR local (Tesseract vía `lectorFoto`). La misión prohíbe llamadas facturables sin autorización ⇒ no se contrata ni cablea una.
3. No hay búsqueda externa (internet). Misma razón ⇒ se deja fuera.
4. `InteligenciaFastLook` (base de conocimiento) no es visión; se deja intacta.

## Decisión de alcance

Se entrega **una rebanada completa y probada** de Priorirdad 1 y 2:

> Escanear código (cámara) o fotografiar etiqueta/pieza → identificar producto en inventario y catálogo de proveedores → ver ubicación(es) registradas → abrir en el mapa 3D.

Fases 3, y la parte de visión IA de la Fase 2, quedan **documentadas como no implementadas** por ausencia de autorización para servicios de pago.

## Cambio implementado

Un solo archivo editado: [components/ubicaciones/LocalizacionFastLook.tsx](../components/ubicaciones/LocalizacionFastLook.tsx).

- Importa `BotonEscanerFoto`.
- Nuevo estado `escanerBuscar`.
- En `vistaBuscar()` añade una fila con **Escanear código** y el botón **Foto o etiqueta** justo bajo el input existente.
- Segunda instancia de `ScannerCodigoBarras` para el escaneo de producto (la primera sigue siendo exclusiva de QR de ubicación).
- Ambos escaneos vuelcan el valor en `setConsulta`, reutilizando el pipeline de `buscarProductos` que ya puntuaba el código exacto a 100.

No se tocan rutas API, SQL, RLS, tablas, precios, costos ni existencias.

## Riesgos y criterios de aceptación

| Riesgo | Mitigación |
|---|---|
| Un código de proveedor podría colisionar con un interno FL. | `buscarProductos` compara contra ambos (`codigo` y `codigo_barras`); `BotonEscanerFoto` muestra la fuente de cada coincidencia (`Inventario FAST LOOK` vs `Proveedor …`). |
| Cámara sin permisos. | Ya cubierto por los dos escáneres: fallback a input `capture="environment"` y mensajes de error explícitos. |
| Sin ubicación registrada. | La tarjeta ya pinta «Ubicación pendiente de registrar». |
| Nuevo flujo rompe producción. | 0 cambios en datos, API o config. Pura UI cliente. |

Criterio de aceptación: en la pestaña **¿Dónde está? → Buscar producto**, pulsar **Escanear código** o **Foto o etiqueta**, elegir una pieza real, y ver su ficha con la(s) ubicación(es) existentes y el botón **Ver en mapa**.
