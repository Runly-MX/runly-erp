# F04-C - Motor de escaneo, lectores HID y terminales Android industriales (Device Hub)

Fecha de cierre: 2026-12-11. SHA inicial: `bce3c8bef`. SHA final de código: `2d121c21f`. Todo local: sin push, sin PR, sin despliegue, sin publicación, sin migraciones a bases compartidas (la migración 15 es del SQLite local del runtime), sin controladores ni cambios globales de Windows, sin captura de teclas de otras aplicaciones, sin hardware ajeno.

Coordinación: al iniciar, el árbol solo tenía un cambio ajeno (`.artifacts/bump-f04/netlab.json` borrado por otra sesión), que no se tocó ni se incluyó en ningún commit. No se encontró trabajo de F05-A en el árbol, en `docs/` ni en el plan maestro; la migración 15 y el anexo 41 se tomaron tras comprobarlo. Todos los commits se hicieron por rutas explícitas.

## Commits

| Commit | Contenido |
|---|---|
| `62405fd20` | CP0: residual de F04-B. Un trabajo ya reenviado muestra "Ya reenviado como trabajo nuevo" y deja de ofrecer Reenviar (`replacedBy`); Rust sigue rechazando un segundo reemplazo; prueba Rust y paso U3b del lab |
| `49737b2ec` | CP1: Runly Scan Engine (contrato `runly.scan-event/v1`, contextos, ensamblador de teclado), perfiles en Rust (migración 15), sección "Lectores" del Device Hub y asistente |
| `5a50074ba` | CP2: integración en Runly POS (resolución exacta de códigos, ambigüedad, cantidad por repetición, contexto de búsqueda por folio) y `scan-engine-lab` |
| `785ed1302` | CP3: adaptador Android por intent (DataWedge + genérico) con pruebas JVM; consumidor de referencia en Inventario |
| `2d121c21f` | Correcciones encontradas en las regresiones (sección 10) y adaptación de labs a la nueva política |

## 1. Dictámenes

| Ámbito | Dictamen | Base |
|---|---|---|
| Lectores USB HID (teclado) | APTO CON CONDICIONES | Ruta de teclado de WebView2 verificada con inyección controlada en el binario real (debug y release-lab). Ningún lector físico probado |
| Lectores Bluetooth HID | APTO CON CONDICIONES, sin evidencia propia | Misma ruta que USB HID (Windows los entrega como teclado); no hay código específico ni prueba con un lector Bluetooth real. Latencia y ráfagas de BT sin medir |
| Captura contextual | APTO | Un solo destino por lectura, adquisición/liberación, sin duplicados tras navegación, cambio de operador o cierre de pantalla; bloqueo en cobro, PIN, autorización, devolución, formularios de caja y Device Hub (lab P1-P7, N1-N5) |
| Android | APTO CON CONDICIONES, solo adaptador | Compila dentro del proyecto Android; 4/4 pruebas JVM. Sin emulador, sin dispositivo, sin terminal industrial, sin SDK de fabricante. No está conectado al webview: no existe un "Runly POS Android" |
| Consumidores externos (fuera de venta) | APTO CON CONDICIONES | Inventario "Buscar o escribir código" usa el motor compartido (prueba de ciclo de vida 1/1, build web). Sin prueba de navegador de esa pantalla |
| Seguridad | APTO | Lecturas nunca confirman, nunca tocan stock/dinero/folios (Z2), rechazo de tamaño y caracteres de control en JS, Rust y Kotlin; permisos sin debilitar (R2b); sin ampliación del SDK |
| Rendimiento | APTO CON CONDICIONES | Release-lab, inyección simulada: fin de lectura a línea en carrito p50 12 ms, p95 16 ms. Tiempos de lector físico NO medidos |
| Hardware físico | NO APTO | Ningún lector, ningún handheld, ningún SDK de fabricante verificado |
| Cierre de F04-C | APTO CON CONDICIONES | Todo el recorrido Windows con evidencia simulada; Android solo como adaptador probado en JVM |
| Piloto y producción | NO APTO | Sin evidencia física; B3-19/S8 sigue abierto |

## 2. ADR breve: cómo captura Runly las lecturas

**Contexto.** Los lectores más comunes en caja son "keyboard wedge": por USB o Bluetooth se anuncian como teclado HID y escriben el código seguido de Enter o Tab. En Android industrial el fabricante entrega la lectura por intent de difusión (Zebra DataWedge) o por SDK propietario. La cámara ya existe en Inventario (zxing).

**Decisión.**
1. Un motor único y puro (`packages/core/src/scan`, export `@runly/core/scan`) que convierte cualquier lectura en un evento versionado y lo entrega a **un** contexto activo. Se usa igual en Runly POS (copia generada `apps/local-runtime/ui/scan-engine.js`, verificada por prueba) y en la app de escritorio.
2. Teclado: solo los eventos `keydown` que la propia ventana ya recibe estando enfocada (fase de captura). Sin hooks globales, sin keylogger, sin permisos de administrador. Windows no entrega teclas de otras aplicaciones a la ventana, así que no hay nada que filtrar ahí.
3. **Raw Input (Win32) evaluado y diferido.** `WM_INPUT` con `hDevice` + `GetRawInputDeviceInfo` sí distingue dispositivos, pero solo en primer plano (salvo `RIDEV_INPUTSINK`, que no se quiere), y para correlacionarlo con las teclas que recibe WebView2 habría que subclasificar el procedimiento de ventana del host Tauri. El beneficio (saber qué teclado escribió) no justifica ese riesgo en esta fase. Consecuencia honesta: un lector HID se configura como **perfil de captura**, nunca como dispositivo identificado.
4. Android: adaptador por intent con nombres verificados de Zebra y una ruta genérica configurable; ningún SDK propietario descargado ni licencia aceptada.
5. La autoridad no cambia: una lectura es entrada, como escribir. Rust decide qué significa (resolución de código, inactivo, ambiguo) y la venta sigue necesitando su autoridad comercial.

**Fuentes oficiales consultadas.** Zebra DataWedge Intent Output (techdocs.zebra.com/datawedge/latest/guide/output/intent); Android BroadcastReceiver y cambios de comportamiento de Android 14 (developer.android.com: `RECEIVER_EXPORTED`/`RECEIVER_NOT_EXPORTED` obligatorio, `getSentFromPackage()` desde API 34); Win32 Raw Input (learn.microsoft.com: About Raw Input, RAWINPUTDEVICE). Honeywell: los nombres de extras de su salida por intent no se pudieron verificar en documentación pública; no se escribió ninguno.

**Alternativas descartadas.** Hook global de teclado (prohibido y equivale a un keylogger); deduplicación global por valor+tiempo (rompe la venta de varias piezas iguales y oculta lecturas; la política es de cada consumidor); exponer el motor a vistas RME3 CUSTOM (no autorizado).

## 3. Arquitectura

```
lector HID (USB/BT) --teclas--> ventana enfocada --keydown (captura)--> attachKeyboard (keyboard.js)
manual (persona + Enter) ------------------------------------------------^           |
Android intent --> AndroidScanReceiver --> ScanCaptureSession --> ScanIntentParser   |  submit({raw, origin, transport, ...})
camara (zxing existente, Inventario) ............................ sin cambios         v
                                                          createScanEngine (engine.js)
                                                          pila de contextos, cola serial
                                                                    |  evento runly.scan-event/v1
                                                                    v
                                     contexto activo: pos.sale | pos.searchSale | hub.scanTest | inventory.lookup
                                                                    |
                                                    consumidor (pos.js -> Rust cart_add / resolve_code)
```

- **Pila de contextos.** El contexto de arriba recibe la lectura. Adquirir el mismo id lo reemplaza en su lugar (sin suscripciones duplicadas); la liberación de un registro viejo no tiene efecto. `setIdentity` (cambio de empresa u operador) vacía la pila. Un contexto puede declarar `alive()`: si su pantalla ya no existe se descarta en vez de quedarse con las lecturas. Un contexto puede declarar `blocked()`: la lectura se rechaza como `BLOCKED` (acción sensible).
- **Cola serial.** Las lecturas se entregan de una en una y en orden; una ráfaga nunca compite consigo misma.
- **Duplicados.** El motor solo descarta un duplicado técnico (el mismo `eventId` reenviado por una fuente nativa). El mismo código dos veces son dos eventos: el consumidor decide (POS suma cantidad; SerialCheck marcaría duplicado).

## 4. Contrato del evento (`runly.scan-event/v1`)

| Campo | Significado |
|---|---|
| `version` | `runly.scan-event/v1` |
| `eventId`, `seq`, `at` | Identificador (el de la fuente si lo trae), secuencia local, fecha (epoch ms) |
| `raw` | Texto exactamente como llegó (sin sufijo de teclado) |
| `value`, `normalized` | Valor tras la normalización del contexto y si difiere de `raw` |
| `origin` | `MANUAL`, `KEYBOARD_PROFILE` (coincidió el prefijo configurado), `KEYBOARD_INFERRED` (ráfaga rápida terminada en el sufijo), `NATIVE`, `ANDROID_INTENT`, `CAMERA`, `LAB_SIMULATED` |
| `transport` | `KEYBOARD`, `KEYBOARD_WEDGE`, `ANDROID_INTENT`, `CAMERA`, `NATIVE`, `LAB` |
| `deviceId`, `symbology` | Solo si la fuente lo informa; si no, `null`. Un lector teclado nunca informa simbología |
| `profileId` | Perfil de captura aplicado |
| `context` | `{ id, kind, consumer }`; `kind` en `ADD_PRODUCT`, `SEARCH_SALE`, `SERIAL`, `INVENTORY_LOOKUP`, `RECEIVING`, `TEXT`, `TEST` |
| `terminalId`, `appId` | Terminal (de la identidad local) y aplicación (`runly.pos`, `runly.desktop`) |

Reglas: nada se inventa; teclear rápido no prueba un lector físico (`KEYBOARD_INFERRED` es una señal auxiliar); la normalización nunca convierte a número (los ceros a la izquierda sobreviven), nunca cambia mayúsculas salvo que el contexto lo pida y nunca toca caracteres interiores. Se rechaza: vacío, más de 256 caracteres, caracteres de control (el separador GS1 `\u001d` es dato y se acepta), origen o transporte desconocidos.

## 5. Perfiles de captura

Tabla `scan_profile` (migración 15 del SQLite local, por empresa + terminal + aplicación, máximo 8): nombre, fuente compatible (`KEYBOARD`, `ANDROID_INTENT`, `CAMERA`, `MANUAL`), prefijo (hasta 8), sufijo (`ENTER`, `TAB`, `NONE`), longitud mínima y máxima, pausa máxima entre caracteres (5-200 ms), simbologías declaradas (informativas), normalización (`trim`, `upper`, `stripPrefix`), autoconfirmación de captura, sonido y aviso visual, estado, versión (conflicto `VERSION_CONFLICT`) y la forma de la última prueba (longitud, sufijo, pausa máxima, número de lecturas): **nunca el valor leído**.

- Rust valida y guarda (`scanProfileSave`, `scanProfileDisable`, `scanTest` requieren `printer.manage`; consultar requiere `receipt.read`); las altas y bajas se auditan.
- Cada perfil se informa como `compatibility: PROFILE_ONLY`, `physicallyCertified: false`.
- El perfil en uso es el de teclado habilitado más reciente; sin perfiles aplica el predeterminado (Enter, 4-128 caracteres, 35 ms).
- La "autoconfirmación" de un perfil solo significa que la lectura se entrega al contexto sin pulsar nada más; está separada por diseño de cualquier confirmación de cobro, que sigue exigiendo la acción explícita de una persona.

## 6. Lectores HID (Windows)

Ensamblador (`keyboard.js`): una ráfaga es una lectura cuando es rápida (pausa entre teclas <= `maxGapMs`) **y** termina en el sufijo configurado, o cuando coincide el prefijo configurado. Entonces el Enter/Tab se consume (no puede pulsar un botón ni confirmar un diálogo) y lo que la ráfaga escribió en el campo se revierte. Sufijo `NONE`: la lectura termina tras una pausa de `maxGapMs x 3`. La pérdida de foco reinicia la ráfaga. Atajos con Ctrl/Alt/Meta nunca cuentan. Una persona que escribe y pulsa Enter en el campo del contexto genera una lectura `MANUAL` (el texto se toma y el campo se vacía en ese instante).

Sección "Lectores" del Device Hub (`ui/devices-scan.js`): lista de perfiles con fuente, estado (En uso / Guardado / Desactivado), sufijo, prefijo, longitudes, pausa, contexto, última prueba y "Perfil de captura, no certificado"; acciones Configurar lector, Editar, Desactivar; diagnóstico de la sesión (entregadas, rechazadas, bloqueadas, sin destino, última lectura sin su valor). Un lector HID no identificado aparece como perfil de captura por teclado, nunca como un dispositivo inventado.

Asistente: 1) tipo de captura; 2) lectura de prueba con su propio registro de teclas (el motor queda en pausa, con tope de 20 s) que muestra exactamente lo recibido, incluido `[Tab]`/`[Enter]`, longitud, pausa máxima y si "parece un lector (sugerencia, no comprobado)"; 3) ajuste (sufijo y pausa sugeridos, nunca impuestos); 4) prueba de lecturas consecutivas por el motor real en un contexto `TEST` con el perfil en borrador (ninguna llega a la venta; si se cierra el Hub a mitad, el contexto y el borrador se descartan solos); 5) guardar. No cambia nada del lector ni del sistema. Capturas claro/oscuro: `f04c-hub-readers-empty`, `f04c-wizard-read`, `f04c-wizard-test`, `f04c-hub-readers-saved`, `f04c-scan-during-payment` (carpeta de capturas del lab, no versionada). Controles nativos navegables con teclado; los resultados siempre se escriben (nunca solo color).

## 7. Seguridad contextual y confirmaciones accidentales

El contexto de venta (`pos.sale`) se bloquea mientras hay en pantalla: cobro abierto (`CHARGE`), panel de devolución (`REFUND`), Device Hub o configuración de dispositivos (`DEVICE_HUB`, donde están la apertura de cajón y la resolución de trabajos UNKNOWN), un campo de PIN visible (`PIN`), un formulario de caja (apertura, movimiento, arqueo: `TILL_FORM`), una autorización o descuento (`APPROVAL`) o falta de operador (`NO_OPERATOR`). Los filtros del historial de ventas se marcan como no sensibles (`data-scan-free`).

Bloqueado: la lectura se rechaza con su motivo en palabras ("Lectura rechazada: termina primero el cobro"); si la ráfaga fue rápida y de 3 o más caracteres, su Enter se consume y lo escrito se revierte aunque no coincida con el perfil (postura conservadora ante la duda). Un Enter de persona en el campo de venta bloqueado se contesta igualmente con el motivo y conserva el texto. El control de tiempos previo de `till.js` en el campo de efectivo se mantiene como defensa en profundidad.

Una lectura nunca ejecuta comandos, nunca abre el cajón, nunca imprime, nunca toca stock, dinero ni folios: solo agrega al carrito, y el carrito sigue necesitando el cobro explícito con su autoridad (lab Z2: una venta, un pago, un folio, solo apertura y esa venta en caja).

## 8. Integración con Runly POS

- `cart_add` por código usa `resolve_code` (Rust): SKU exacto y luego código de barras exacto, conservando mayúsculas y ceros; dos o más coincidencias en la misma columna: `CODE_AMBIGUOUS` (antes se elegía una en silencio con `LIMIT 1`); equivalencia GS1 solo para códigos de barras (UPC-A de 12 dígitos = EAN-13 con 0 inicial); `INVALID_CODE` para vacío, más de 128 caracteres o controles distintos de GS.
- La búsqueda local devuelve todas las coincidencias exactas para que una persona elija ante un código ambiguo.
- Repetir la lectura suma cantidad en la misma línea; código desconocido: no agrega nada, nunca se interpreta como cantidad, precio o comando ("Código desconocido: X" y lista de coincidencias); artículo inactivo: rechazado con motivo; variante: su código exacto agrega esa variante.
- F8 espera una lectura en curso antes de preparar el cobro; el carrito se conserva.
- Funciona sin conexión, en POS independiente, con Edge permanente, Edge híbrido y contingencia: el motor es local y la resolución usa el catálogo descargado (labs edge-pos, edge-hybrid).

Códigos: EAN-13/8, UPC-A/E, Code128, Code39, QR y DataMatrix llegan como texto (sin decodificadores propios; el lector decodifica). GS1-128/DataMatrix con separador GS se aceptan como dato; los identificadores de aplicación GS1 no se interpretan. Códigos de peso variable (prefijos 02 y 20-29) **no** se interpretan: se buscan como código exacto; su lectura pertenece a F04-D.

## 9. Android

Proyecto: `apps/desktop/src-tauri/gen/android` (Tauri, `com.racoondevs.runlyerp`, minSdk 24, targetSdk 36). Paquete `com.racoondevs.runlyerp.scan`:

- `ScanIntentParser` (Kotlin puro): DataWedge con los extras verificados `com.symbol.datawedge.data_string`, `com.symbol.datawedge.label_type`, `com.symbol.datawedge.source`; la acción es la que el administrador escribe en el perfil de DataWedge, así que es configuración. Ruta genérica: acción y claves de extras configuradas tal como las muestra la herramienta del fabricante (Honeywell, Datalogic, Urovo, Newland...). Valida acción exacta, como máximo 32 extras, texto (no otro tipo), vacío, 256 caracteres, controles (GS permitido), formato de la configuración (nombres con puntos, sin espacios ni `;`), remitente permitido. La simbología solo se informa si la etiqueta de DataWedge, sin `LABEL-TYPE-` ni separadores, es una simbología del motor; si no, `null` y la etiqueta cruda queda en `vendorLabel`. La genérica nunca deduce simbología.
- `ScanCaptureSession`: el receptor existe solo con un contexto adquirido **y** la actividad en primer plano; liberar, pausar o cambiar de identidad lo desregistra; una liberación vieja no hace nada; re-adquirir no duplica; una difusión tardía no llega a nadie; límite de 20 lecturas por segundo (el exceso se descarta, no se encola).
- `AndroidScanReceiver`: registro dinámico con `ContextCompat.registerReceiver(..., RECEIVER_EXPORTED)` (el remitente es otra app; Android 14 exige el indicador), nada declarado en el manifiesto (una difusión nunca arranca la app), solo valores `String` leídos, remitente con `getSentFromPackage()` en API 34+ (`senderVerified=false` antes de API 34 o si el sistema no lo informa). Una difusión nunca es autorización comercial y la captura no concede impresión, cajón, archivos, shell ni administración.

Niveles de evidencia (separados): compilación dentro del proyecto Android: sí (`compileArm64DebugKotlin`); prueba unitaria JVM: 4/4 (`:app:testArm64DebugUnitTest -x rustBuildArm64Debug`); intent simulado: solo como extras simulados en las pruebas JVM; emulador: no ejecutado; dispositivo real: no; terminal industrial real: no; SDK de fabricante verificado: no.

Bloqueos exactos para un recorrido Android completo: (1) no hay puente del adaptador al webview (plugin Tauri `@TauriPlugin` + comando + `submit` en el motor JS); (2) no existe una app Runly POS Android (fuera de alcance); (3) DataWedge requiere un perfil configurado en un dispositivo Zebra; (4) los nombres de Honeywell necesitan su documentación oficial o el dispositivo; (5) SDKs propietarios (EMDK, Honeywell Data Collection) requieren aceptar licencias del fabricante: no se descargaron.

## 10. Consumidor de referencia (fuera de la venta)

Inventario, pantalla Escanear, campo "Buscar o escribir código" (`ScanSearchField.jsx`), con `apps/desktop/src/lib/scanEngine.js`:

- Adquiere `inventory.lookup` (`INVENTORY_LOOKUP`) solo mientras el campo tiene foco y lo libera al perder foco o desmontarse.
- La lectura de un lector (ráfaga + Enter) se resuelve como código exacto con la normalización propia de Inventario (`normalizeScanCode`: folio, serie, número de activo, enlace QR).
- El Enter de una persona no se toma: sigue la lógica de sugerencias existente (el contexto no declara `input`).
- El escucha de teclado del escritorio solo existe mientras alguna pantalla tiene un contexto: sin contexto ninguna tecla de la app se mira, se consume ni se revierte (prueba `scanEngine.test.js`).
- La cámara (zxing) sigue su ruta existente sin cambios: capacidad condicionada, fuera del motor en esta fase.
- Preparación para SerialCheck: el tipo de contexto `SERIAL` existe y la política de duplicados es del consumidor (marcar, no sumar). No se modificaron módulos desplegados ni ZIPs de otras sesiones, y no se habilitó nada para vistas RME3 CUSTOM.

## 11. Laboratorios (binario real, evidencia simulada)

`apps/local-runtime/scripts/scan-engine-lab.mjs`: backend real desechable, aprovisiona con el binario debug y continúa sin red con `LAB_EXE` (debug o release-lab). Todos los "lectores" son **inyección de teclado controlada** (CDP `Input.dispatchKeyEvent` sin pausa entre teclas): ejercitan la misma ruta de `keydown` de WebView2 que un lector HID, pero no son evidencia USB ni Bluetooth.

Resultado: 35/35 en debug y 35/35 en release-lab (dos corridas). Pasos: S0-S1 preparación; C1 pantalla de bloqueo (PIN); C2 un solo contexto; W1-W3 asistente (sufijo Tab detectado como sugerencia, ceros iniciales, lecturas consecutivas en `TEST`, guardado sin el valor, liberación); R1 lectura Tab; R2 cinco lecturas iguales = una línea cantidad 5; R2b un cajero no cambia perfiles; R3 EAN-13 con ceros y su forma UPC-A = mismo artículo; R4 mayúsculas significativas; R5 ambiguo lista ambos; R6 desconocido; R7 inactivo; R8 variante; R9 manual lento = `MANUAL`; R10 nombre + Enter = lista; F1 16 lecturas distintas seguidas, todas en orden; P1 cobro abierto (ni importe ni confirmación); P2 el cobro explícito sigue funcionando; P3 PIN de supervisor; P4 devolución; P5 movimiento de caja; P6 Device Hub; P7 Hub cerrado a mitad de una prueba; N1 cambio de contexto a búsqueda por folio; N2 liberación; N3 cinco refrescos sin duplicar; N4 pérdida de foco a mitad de ráfaga; N5 cambio de operador; X1 tamaño, controles, duplicado técnico, origen desconocido y control rechazado por Rust; M1 mediciones; Z1 persistencia tras reinicio; Z2 integridad.

Defectos encontrados por el lab y corregidos antes de cerrar: concatenación de lecturas por la ruta manual cuando el campo se vaciaba al terminar la venta y no al tomar el texto; búsqueda exacta que devolvía un solo candidato para un código ambiguo (`LIMIT 1`); el campo de PIN permanente del panel de desarrollo (solo lab, se elimina en producto) bloqueaba la venta; un Enter de persona con la venta bloqueada no daba ningún aviso; el contexto de prueba del asistente y el perfil en borrador sobrevivían al cierre del Hub; en el escritorio, sin contexto, el ensamblador habría consumido ráfagas rápidas en cualquier pantalla (ahora solo escucha con un contexto activo).

## 12. Mediciones (release-lab, inyección simulada)

Binario `target-pos-lab/release`, mismo equipo de desarrollo, sin red tras aprovisionar, 200 productos. Dos corridas, valores de la segunda (la primera coincide dentro de 1-2 ms).

| Medida | n | p50 | p95 / valor |
|---|---|---|---|
| Fin de lectura (Enter) a línea en carrito visible en la página | 40 | 12 ms | 16 ms |
| Búsqueda exacta + alta en carrito (comando, dentro de la página) | 40 | 4 ms | 6 ms |
| Ráfaga de 16 códigos distintos | 16 | - | 531 ms en total |
| Ráfaga de 50 lecturas del mismo producto | 50 | - | 1236 ms, 40 lecturas/s |
| Proceso host (sin procesos WebView2) al final | - | - | CPU 0.9 s acumulados, 37 MB de memoria de trabajo |

Límites: las lecturas por segundo están limitadas por la inyección (una ida y vuelta CDP por tecla), no por el motor; ningún tiempo es de un lector físico (los lectores reales tardan lo que su firmware y su enlace USB/Bluetooth tarden). Impacto en la confirmación comercial: por construcción ninguna lectura se procesa durante el cobro (bloqueada); no se midió una comparación antes/después del tiempo de confirmación.

## 13. Regresiones (secuenciales, código final `2d121c21f`)

| Suite | Resultado |
|---|---|
| `cargo test` completo (target-pos) | 115 pasadas, 0 fallidas, 6 ignoradas (preexistentes), 22 suites |
| `packages/core` | 34/34 |
| `packages/local-identity` (incluye contrato Device Hub del SDK) | 45/45; SDK y local-identity sin cambios |
| Escritorio `scanEngine.test.js` | 1/1 |
| Android JVM | 4/4 |
| pos-lab | 57/57 |
| till-lab | 31/31 |
| receipt-lab | 21/21 |
| refund-lab | 21/21 |
| https-lab | 21/21 |
| edge-pos-lab | 48/49: el único fallo es B3-19 (abierto, igual que en F04-B) |
| edge-hybrid-pos-lab | 18/18 |
| device-hub-lab (F04-A) | 20/20 |
| device-hub-f04b-lab (impresión y cajón) | 33/33 |
| scan-engine-lab | 35/35 debug, 35/35 release-lab x2 |
| `pnpm --filter ./apps/desktop build:web` | correcto (requirió el alias `@runly/core/scan` en Vite) |
| `pnpm lint` | sin errores |

Adaptaciones de labs por la nueva política (no ocultan fallos): receipt, device-hub, device-hub-f04b y edge-hybrid cierran el panel de dispositivos con su botón "Cerrar" antes de vender; edge-pos cierra el panel de devolución antes de vender; till C5 acepta que la lectura en el campo de efectivo la rechace primero el motor (sigue sin venta y con el campo vacío); device-hub T2 espera el lector como implementado y la báscula como no implementada.

## 14. Matriz de compatibilidad

| Fuente | Estado | Evidencia |
|---|---|---|
| Lector USB HID con sufijo Enter | Soportado por perfil | Inyección simulada en binario real |
| Lector USB HID con sufijo Tab | Soportado por perfil | Inyección simulada en binario real |
| Lector USB HID sin sufijo | Soportado por perfil (`NONE`, por pausa) | Prueba unitaria |
| Lector con prefijo configurado | Soportado (`KEYBOARD_PROFILE`) | Prueba unitaria |
| Lector Bluetooth HID (SPP no) | Misma ruta que USB HID | Ninguna propia |
| Captura manual | Soportado | Lab R9/R10 |
| Zebra DataWedge (intent) | Adaptador probado en JVM | Extras verificados en documentación; sin dispositivo |
| Honeywell y otros por intent | Ruta genérica configurable | Sin nombres verificados; sin dispositivo |
| SDK propietario (EMDK, Honeywell) | No implementado | Licencias no aceptadas |
| Cámara | Ruta existente de Inventario (zxing), fuera del motor | Sin cambios |
| Ningún modelo de lector | Certificado | - |

## 15. Riesgos residuales

- La inferencia por tiempos es auxiliar: un lector Bluetooth con ráfagas irregulares puede superar 35 ms; el asistente sugiere el doble de la pausa medida (mínimo 35, máximo 200), pero sin un lector real no está comprobado.
- Un perfil con sufijo Tab y un lector que manda Enter cae en la ruta manual: funciona (búsqueda exacta) pero se informa como `MANUAL`.
- El bloqueo por "formulario de caja visible" es conservador: cualquier formulario nuevo en `#tillform` bloquea la venta hasta cerrarse; los paneles no sensibles deben marcarse con `data-scan-free`.
- Sin Raw Input no se distingue un lector de un teclado; dos lectores en la misma caja comparten perfil.
- Android no está conectado al webview y no tiene evidencia de dispositivo.
- B3-19/S8 (tráfico WebView2) sigue abierto y fuera de F04-C.

## 16. Propuesta F04-D (no iniciada)

Básculas y venta por peso: códigos de peso variable GS1 (prefijos 02 y 20-29) con dígito verificador, configuración por empresa de la estructura (PLU + peso o precio), básculas por serie/USB con lectura estable y tara, contexto `ADD_PRODUCT` con cantidad decimal decidida por Rust, y su laboratorio con báscula simulada. Opcional según prioridad: puente Tauri del adaptador Android al webview y prueba en emulador; Raw Input si un piloto necesita distinguir lectores. F04-D solo con autorización explícita.
