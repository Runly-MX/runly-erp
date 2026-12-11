# F04-A - Device Hub Core, impresión Windows y gestión de periféricos

Fecha: 2026-12-10. SHA inicial: `bc3899471` (árbol limpio; la F03-E cerró en `213eda9f8`). Commits propios: `12bfa1007` (CP1), `d0fcb990b` (CP2) y el de este informe (`git log --grep "F04-A"`). Sin push, sin despliegue, sin migraciones a bases compartidas. Producción, distribución comercial y piloto Edge siguen **NO APTO**.

## 1. Dictámenes

| Área | Dictamen | Base |
|---|---|---|
| Device Hub Core | APTO CON CONDICIONES | Vive dentro del runtime nativo existente; sin servicio nuevo. Solo existe un tipo de dispositivo real (impresora de comprobantes) |
| Registro de dispositivos | APTO CON CONDICIONES | Un registro por terminal derivado de `printer_config`; los demás tipos se declaran "no disponibles", sin controladores ficticios |
| Adaptadores | APTO CON CONDICIONES | `WINDOWS_GDI` (F02-D, intacto) y `ESCPOS_RAW` (nuevo); TCP/Bluetooth/USB directo no existen (F04-B) |
| SDK y permisos | APTO CON CONDICIONES | Contrato cerrado y validado en `packages/local-identity`; no hay consumidor RME3 real aún |
| Impresión Windows | APTO CON CONDICIONES | Trabajo RAW aceptado por el spooler real (sobre un puerto `nul:`); sin impresora térmica |
| Generación ESC/POS | APTO | 10 pruebas de bytes (vectores dorados, inyección, límites, perfiles) |
| Perfiles 58/80 mm | APTO CON CONDICIONES | Declarativos; ningún modelo certificado |
| Cola persistente | APTO | Estados y recuperación del F02-D reutilizados; probados con el adaptador nuevo |
| Recuperación | APTO | Laboratorio: caída antes y después de enviar, tiempo agotado, impresora fuera de línea |
| Diagnóstico | APTO CON CONDICIONES | Conteos y errores frecuentes sin contenido de ventas; sin exportación a archivo (pendiente) |
| Interfaces | APTO CON CONDICIONES | Pantalla propia en el POS nativo probada con teclado y ratón reales; no se probó táctil ni lector de pantalla |
| POS autónomo | APTO CON CONDICIONES | Venta, reimpresión, corte y devolución (esta última por prueba Rust, no por laboratorio) |
| Edge permanente / híbrido | NO EJERCIDO | El Device Hub es local a cada caja; `edge-pos-lab` y `edge-hybrid-pos-lab` no se reejecutaron (ver sección 12) |
| Compatibilidad RME3 | APTO CON CONDICIONES | Un módulo personalizado no puede pedir hardware: `rme3-custom-view` no tiene runtime nativo |
| Seguridad | APTO CON CONDICIONES | Sección 9 |
| Rendimiento | APTO | Sección 11 |
| Hardware físico | **NO APTO** | Ninguna impresora térmica probada; nada se declara certificado |
| Cierre de F04-A | APTO CON CONDICIONES | |
| Inicio de F04-B | APTO CON CONDICIONES | Solo con autorización; ver sección 14 |

## 2. ADR: arquitectura

- **Decisión.** El Device Hub es un módulo del runtime Rust existente (`apps/local-runtime`): `escpos.rs` (generador), `print.rs` (adaptadores Windows), `store/docs.rs` (registro, cola, diagnóstico), acción `devices` de `pos_doc`. No se crea un servicio local permanente ni un puerto privilegiado: el hardware lo toca solo el binario nativo, y la interfaz le habla por los comandos Tauri cerrados que ya existían (`pos_doc`, `pos_print`).
- **Por qué no un agente local aparte.** Un servicio con puerto exige autenticación de origen, protección contra solicitudes cruzadas y otro ciclo de instalación. No hay necesidad demostrada: los consumidores de F04-A viven dentro del runtime. Si una modalidad web lo exigiera, el contrato (sección 5) obliga a autenticación, orígenes autorizados y límites antes de abrir nada.
- **Por qué el spooler y RAW.** Windows ofrece dos rutas documentadas: dibujar con el controlador (GDI, ya existente) o escribir bytes con tipo de datos `RAW` mediante `StartDocPrinter/WritePrinter`. No todos los controladores aceptan RAW; por eso es un adaptador distinto y elegido por la persona, no un reemplazo.
- **Bluetooth.** Bluetooth Classic (SPP), BLE y adaptadores propietarios son transportes diferentes; que una pantalla "conecte por Bluetooth" no implica compatibilidad con cualquier impresora. No se implementó nada (F04-B); el contrato no lo promete.
- **Carga bajo demanda.** Nada de hardware se inicializa al arrancar: la enumeración de impresoras ocurre al abrir la pantalla y el generador es código puro sin estado.

Fuentes de la práctica de Windows: documentación de Microsoft de `EnumPrintersW`, `StartDocPrinter` (campo `pDatatype`) y `WritePrinter`; y la de Epson ESC/POS (`GS ( k`, `GS k`, `GS v 0`, `GS V`, `ESC t`).

## 3. Modelo de dispositivos

Registro por terminal (acción `devices`):

`deviceId` estable (`receipt_printer:<terminal>`), `role`, `type` (RECEIPT_PRINTER), `transport` (WINDOWS_SPOOLER), `adapter`, `name`, `alias`, `profile`, `capabilities`, `state` (CONFIGURED / UNCONFIGURED), `compatibility` (BY_PROFILE o DRIVER_RENDERED), `testLevel` (NONE, SENT, OPERATOR_CONFIRMED, FAILED_OR_UNKNOWN, PENDING), `lastTest`, `physicallyCertified` (siempre `false` mientras no exista evidencia física registrada), `terminalId`, `config`.

- **Detectado vs configurado.** La enumeración de Windows (`pos_print printers`) muestra lo detectado; solo lo guardado con `printerSet` es un dispositivo configurado.
- **Evidencia por impresora.** El nivel de prueba se calcula con el último trabajo `TEST` de la impresora actual: cambiar de impresora lo reinicia a `NONE`.
- **Honestidad.** `cash_drawer`, `scanner`, `scale`, `customer_display` y `label_printer` aparecen en `notImplemented`; las capacidades `drawer` y `status` son `false`.
- Migración local **13** (`013_device_hub.sql`, aditiva): `printer_config.adapter/profile/alias` y `print_job.adapter/payload_sha/payload_bytes`. Las terminales existentes quedan en `WINDOWS_GDI` sin cambios. Los almacenes más antiguos que 13 no se pueden abrir con un binario viejo (`SCHEMA_TOO_NEW`), como siempre.

## 4. Adaptadores

| Adaptador | Qué hace | No hace |
|---|---|---|
| `WINDOWS_GDI` | F02-D sin cambios: el controlador dibuja líneas y logotipo | No manda comandos de impresora |
| `ESCPOS_RAW` | Genera ESC/POS en Rust al reclamar el trabajo y lo entrega al spooler con tipo `RAW` | No funciona con controladores que rechazan RAW; impresoras que piden nombre de archivo (PDF) se rechazan con `PRINTER_NEEDS_DIALOG`; no cambia la impresora predeterminada ni instala controladores |

Fallas con código estable: `PRINTER_NOT_FOUND`, `PRINTER_OFFLINE`, `PRINTER_PAPER_OUT`, `PRINTER_ERROR`, `PRINTER_OPEN_FAILED:n`, `SPOOLER_REFUSED:n`, `RAW_WRITE_FAILED:n`, `RAW_PAYLOAD_SIZE`, `SPOOLER_TIMEOUT`.

## 5. SDK y permisos

`packages/local-identity/src/device-hub.js` (`checkDeviceRequest`), 5 pruebas:

- Vocabulario **cerrado**: `list`, `capabilities`, `status`, `configure`, `testPrint`, `printDocument`, `reprintDocument`, `jobStatus`, `resolveJob`. Cada operación mapea a una capacidad que ya existe (`pos.receipt.read`, `pos.printer.manage`).
- Un documento se nombra por tipo (`SALE`, `REFUND`, `CASH_CLOSE`) e id UUID; nunca se transporta contenido.
- Cualquier clave como `bytes`, `raw`, `escpos`, `command`, `shell`, `sql`, `path`, `url`, `host`, `port`, `usb`, `serial`, `driver`, incluso anidada, refuta la solicitud.
- Superficies sin runtime nativo (`browser`, `rme3-custom-view`, `runly-edge-host`) no imprimen: ni silenciosamente ni nada.
- Las capacidades las resuelve el runtime desde la concesión firmada del usuario; una concesión escrita dentro de la solicitud se ignora.
- Sin shell, SQL, archivos, USB genérico, serie arbitraria, bytes irrestrictos ni TCP arbitrario. No se abrió ninguna API local.
- **Navegador convencional:** no puede imprimir en silencio ni hablar con USB; la interfaz debe ofrecer el flujo de impresión del navegador o pedir Runly POS/Desktop. Hoy no existe ningún consumidor RME3 de referencia; el contrato lo deja listo y queda pendiente conectarlo (F04-B o posterior).

## 6. Generador ESC/POS y perfiles

`src-tauri/src/escpos.rs`. Elementos tipados (`Text`, `Feed`, `Logo`, `Qr`, `Barcode`, `Cut`); los bytes solo salen de ahí.

- Página de códigos PC858 (`ESC t 19`): acentos, eñe, signos invertidos y euro. Caracteres sin glifo salen como `?`. El número 19 es el de firmware compatible con Epson; en otras marcas es **sin verificar**.
- El texto es dato: todo byte menor a 0x20 y DEL se descarta, de modo que un nombre de producto no puede formar una secuencia ESC/GS/DLE (prueba con ESC @, GS V, DLE ENQ, FS, NUL).
- Raster `GS v 0` en bandas de 128 filas, con ajuste al ancho del perfil (nunca amplía); QR modelo 2 (`GS ( k`); Code128/EAN13/Code39 validados; corte parcial `GS V 66 3` solo si el perfil declara cortador (si no, avance de papel).
- Límites: 256 KiB, 2000 elementos, 128 caracteres por línea, QR de 300 bytes. Se rechaza; no se trunca en silencio.
- Perfiles: `generic-58`, `generic-58-cutter`, `generic-80`, `generic-80-nocut`, `text-80` (sin gráficos). El perfil fija el papel y el máximo de columnas. 58 mm = 384 puntos y 32 columnas; 80 mm = 576 y 48; **no se asume que toda impresora de 58 mm tenga ese ancho real**: la persona puede bajar las columnas.
- Capacidad no declarada = no se emite y se reporta (`skipped`).
- ESC/POS arbitrario desde plantillas queda excluido; el contrato para Ticket Designer (F05) es el mismo: elementos tipados + perfil.

## 7. Documentos y cola

- El documento histórico (snapshot inmutable de F02-D) no cambia al cambiar de impresora. Plantilla, renderizado (`doc_lines` + `escpos`), perfil, transporte y trabajo están separados.
- Los bytes se generan al reclamar el trabajo (antes de `SENDING`) y se guarda `payload_sha` y `payload_bytes` (hash y largo, nunca contenido). Si no se puede generar, el trabajo no pasa a `SENDING`.
- Estados: `QUEUED`, `SENDING`, `SUBMITTED` (aceptado por el spooler, **no** impreso), `FAILED`, `UNKNOWN`, `CANCELLED`, `PRINTED_CONFIRMED` (solo una persona). Una pérdida de respuesta o un reinicio durante el envío deja `UNKNOWN`, nunca se reenvía solo.
- La impresión ocurre después de confirmar la venta, fuera del candado del runtime y con tiempo límite: la venta nunca espera al hardware.

## 8. Interfaz

`ui/devices.js`, botón "Impresora" del POS. Campos: impresora detectada, nombre corto, método, perfil (solo con ESC/POS directo; el papel se oculta porque lo fija el perfil), columnas, margen, modo. Muestra estado, "compatible según el perfil declarado" y "no certificada físicamente", nivel de prueba, capacidades por perfil, diagnóstico y lo aún no disponible. Asistente de prueba: elegir, guardar, imprimir prueba y preguntar "¿salió el papel con la prueba legible?" (Sí/No). La respuesta de una persona es evidencia de **esa** impresora, no una certificación del modelo.
Capturas (claro y oscuro) del laboratorio en `%TEMP%\runly-f04a-shots` (no se versionan). Tamaño y operación táctil: no probados.

## 9. Seguridad (pruebas)

| Caso | Evidencia |
|---|---|
| Acceso sin permiso | Laboratorio E2: cajero no configura ni prueba; operador sin `receipt.read` no ve nada |
| Dispositivo de otra terminal | `device_hub.rs`: otra terminal no ve dispositivo ni trabajos |
| Configuración manipulada | Perfil inexistente, columnas fuera del perfil, alias con control, método desconocido: rechazados |
| Documento enorme | `escpos.rs`: `ESCPOS_TOO_LARGE`, `ESCPOS_TOO_MANY_ELEMENTS`, `ESCPOS_QR_SIZE` |
| Caracteres de control / comandos inyectados | Vectores en `escpos.rs`; laboratorio P2: un motivo de reimpresión con ESC y GS produce una sola `ESC @` y un solo corte en todo el payload |
| Identidad de trabajo repetida | Un trabajo AUTO por documento (índice único); reclamar uno `UNKNOWN` se rechaza; el laboratorio verifica un solo trabajo por documento |
| Cambio de dispositivo durante impresión | El destino se fija al reclamar; cambiar la configuración no afecta un trabajo `SENDING` |
| Módulo personalizado | `rme3-custom-view` sin runtime nativo; claves prohibidas anidadas |
| Origen web no permitido | No aplica: no hay API local |
| Logs | Eventos sin contenido del documento (los de F02-D); el hash y el largo reemplazan al contenido |

Pendiente (F04-B): contrato de destinos de red autorizados (protección contra redirecciones, DNS y servicios ajenos).

## 10. Laboratorio

`apps/local-runtime/scripts/device-hub-lab.mjs`: POS real (debug, SHA-256 `49dfcd2e…`) manejado por DevTools con teclado y ratón reales, rutas reales de comercio sobre PostgreSQL desechable, **sin red** desde la primera sincronización. Resultado: **20 OK, 0 FAIL** (segunda corrida; la primera tuvo dos FAIL por aserciones del propio laboratorio, texto envuelto y mayúsculas, corregidas sin tocar el producto).

Dos modos, que no se deben confundir:
- **Receptor controlado** (`RUNLY_LR_RAW_SINK_DIR`, solo compilaciones de laboratorio): escribe a archivo los bytes exactos. Prueba generación y cola, no transporte.
- **Spooler real**: los mismos bytes con tipo `RAW` a la impresora virtual "OneNote (Desktop)" cuyo puerto es `nul:`: el spooler acepta (trabajo 53) y el puerto descarta. No imprime nada. Prueba la secuencia `OpenPrinter/StartDocPrinter(RAW)/WritePrinter` y el estado del spooler, no la impresión.

| # (spec 23) | Escenario | Evidencia | Tipo |
|---|---|---|---|
| 1 | Enumeración | E1: 2 impresoras en 35 ms | Spooler |
| 2, 3 | Configuración y persistencia | C1 (pantalla real, reinicio) | UI |
| 4 | Comprobante | P1 | Bytes |
| 5, 6 | 58 y 80 mm | T1 (sin corte, 32 col), T3 (regla de 48, corte) | Bytes |
| 7 | Acentos y símbolos | T1: `á é í ó ú ñ Ñ ¿ ¡ € £` en PC858 | Bytes |
| 8 | Logotipo | P1: `GS v 0` | Bytes |
| 9, 10 | QR y código de barras | T1: `GS ( k`, `GS k 73`, `GS k 67` | Bytes |
| 11, 12 | ESC/POS verificable y envío | P1 (hash), R1 | Bytes + spooler |
| 13, 14 | Venta real e impresión después de confirmar | P1 (263-338 ms de F8 a confirmada en debug) | Binario real |
| 15 | Devolución | `refund.rs` (prueba Rust): folio propio, sin efectos. **No** pasó por el laboratorio | Bytes |
| 16 | Corte | Z1 | Bytes |
| 17 | Reimpresión | P2 | Bytes |
| 18 | Impresora no disponible | F1 | Binario real |
| 19 | Tiempo agotado | F2: `UNKNOWN`, bytes tardíos no promueven el estado | Binario real |
| 20, 21 | Reinicio durante envío y recuperación | F3 (después de entregar), F5 (antes de entregar) | Binario real |
| 22 | Resultado desconocido | F3, F4 | Binario real |
| 23 | Sin efectos comerciales duplicados | Z2: 6 ventas, 6 pagos, 6 folios contiguos | SQLite |
| 24 | Permisos insuficientes | E2, Z1 | Binario real |
| 25 | Sin internet | N1 | Binario real |

Hardware físico, cortador, papel, códigos de barras legibles y lectura de QR: **sin evidencia**. "Microsoft Print to PDF" no acredita nada de esto y aquí ni siquiera acepta RAW (se rechaza con `PRINTER_NEEDS_DIALOG`).

## 11. Rendimiento

| Medida | Resultado | Notas |
|---|---|---|
| Enumeración de impresoras | 35 ms (2 impresoras) | Corre fuera del candado |
| Generación ESC/POS, 200 líneas + logotipo de 576x200 | p50 2.1 ms, p95 4.0 ms | Build **debug**, 30 corridas (`tests/escpos.rs`) |
| F8 a venta confirmada, AUTO + ESC/POS | 263 y 338 ms | Build **debug**, dos corridas, sin objetivo comercial |
| F8 a venta confirmada, AUTO + GDI, release-lab | mediana 79 ms, p95 97 ms | `receipt-lab` P4 (30 ventas), objetivo 300 ms |
| Till-lab release | mediana 82 ms, p95 176 ms | |
| Confirmación de cargo / devolución, release-lab | p95 26.3 ms / 56.7 ms | `refund-lab` P1 |

No hay medición de venta con AUTO + ESC/POS en **release**: el laboratorio de Device Hub no tiene pasada release. Como el generador ocupa unos milisegundos, está fuera de la confirmación financiera y no hay espera de hardware en ella, no se espera un cambio, pero no está medido. No se midió memoria ni recuperación con mucha cola. No se inventan velocidades de impresión.

## 12. Regresiones

| Suite | Resultado |
|---|---|
| `cargo test` runtime (todas las pruebas) | verde; 17 nuevas (escpos 10, device_hub 6, refund 1) y 2 pruebas históricas ajustadas |
| `cargo test --test print_win -- --ignored` | 2 verdes (incluye RAW real) |
| `packages/local-identity` | contrato nuevo 5/5 |
| Host Edge `SCHEMA_TOO_NEW` | 2 pruebas nuevas (`edge-schema-gate.test.mjs`) |
| `receipt-lab` (con release) | OK, 21 |
| `till-lab` (con release) | OK, 31 |
| `refund-lab` (con release) | OK, 21 |
| `pos-lab` (sin pasada release) | OK, 57 |
| `device-hub-lab` | OK, 20 |
| `https-lab`, `edge-pos-lab`, `edge-hybrid-pos-lab` | **No reejecutados.** No hay cambio en TLS, vinculación ni sincronización Edge; la migración local 13 es aditiva. Queda por corroborar antes de F04-B |
| Lint y build web | No ejecutados: sin cambios en `apps/desktop` ni `packages/ui` |

Dos pruebas históricas (`commerce_sync`, `refund`: actualización desde v6/v7) leen columnas v13 durante una venta; se les prestan las columnas como ya hacían con las v11/v12 y se retiran antes de actualizar. Es un ajuste de las pruebas, no del producto.
Binarios: `target-pos` debug `49dfcd2e…`, release-lab `9ec6869e…` (reconstruido; el anterior era de esquema v12 y rompía la pasada release).

## 13. Matriz de compatibilidad

| Tipo | Transporte | SO | Adaptador | Capacidades implementadas | Protocolo | Software | Virtual | Físico | Limitaciones | Dictamen |
|---|---|---|---|---|---|---|---|---|---|---|
| Impresora comprobantes | Spooler Windows | Windows 11 | `WINDOWS_GDI` | texto, negritas, logotipo, paginación | n/a | Sí (F02-D) | PDF | No | Lo dibuja el controlador | Funcional; sin impresora térmica real |
| Impresora comprobantes | Spooler Windows (RAW) | Windows 11 | `ESCPOS_RAW` | texto, acentos PC858, raster, QR, Code128/EAN13/Code39, corte por perfil | Vectores de bytes | Sí (20/20) | Puerto `nul:` | **No** | Controladores que rechazan RAW; páginas de códigos de otras marcas sin verificar | **Compatible según perfil, no certificada** |
| Impresora 58 / 80 mm marcas (Epson TM-T20/T88, Xprinter, Star en modo ESC/POS) | USB vía spooler | Windows | `ESCPOS_RAW` | igual | Sí | Sí | No | No | Sin hardware | Sin dictamen |
| Cajón, escáner configurable, báscula, pantalla de cliente, etiquetas | n/a | n/a | n/a | ninguna | n/a | n/a | n/a | n/a | No implementados | N/A |
| Impresora de red, Bluetooth, serie | n/a | n/a | n/a | ninguna | n/a | n/a | n/a | n/a | F04-B | N/A |
| Android / Linux | n/a | n/a | n/a | ninguna (`PRINTING_UNSUPPORTED_PLATFORM`) | n/a | n/a | n/a | n/a | El contrato no los promete | N/A |

Hardware de referencia propuesto para F04-E (sin comprar nada): una impresora de 80 mm con cortador (Epson TM-T20III o equivalente) y una de 58 mm USB genérica con y sin cortador, ambas con controlador genérico "Generic / Text Only" o RAW.

## 14. Bloqueos y pendientes

1. **Hardware físico**: ninguna impresora térmica probada; el dictamen físico es NO APTO.
2. **Devolución** impresa solo por prueba Rust, no por laboratorio de interfaz.
3. **Sin consumidor RME3 de referencia**; el contrato está en SDK pero no conectado a un módulo.
4. **Lector HID / Enter de escáner**: no tocado. Contrato para F04-C: evento `{origen, valor, simbología?, sufijo, contexto, duplicado, permiso}`; el Enter de un escáner nunca debe confirmar un cobro o devolución (hoy el POS ya separa el campo de escaneo; hay que fijarlo con una prueba en F04-C).
5. **Diagnóstico exportable** a archivo: no implementado.
6. **Cajón de dinero**: no implementado; la capacidad se reporta como no disponible. Mismo contrato (efecto físico, no repetible solo) cuando llegue.
7. **Táctil y lectores de pantalla** de la pantalla nueva: no probados.
8. **WebView2 B3-19 / S8**: no integrado. La sonda de F03-E mostró que los argumentos de endurecimiento eliminan los CONNECT, pero fijar `additionalBrowserArgs` reemplaza los valores por defecto de Tauri/WebView2 y debe certificarse con varias corridas de `edge-pos-lab` y revisando sandbox y TLS. No se hizo; sigue ABIERTA.
9. **Servicio de Windows**: el host ejecutable existente no es un servicio del Service Control Manager (no se registra, no reinicia solo, no corre sin sesión). Sigue siendo bloqueo del piloto. Authenticode, DPAPI entre cuentas, TPM y validación física: pendientes.
10. **Pasada release del laboratorio de Device Hub**: no existe.
11. `https-lab`, `edge-pos-lab`, `edge-hybrid-pos-lab`: sin reejecutar (sección 12).

Pruebas de arranque: `SCHEMA_TOO_NEW` del host Edge queda cubierto a nivel de función de estado (`migrationState`) y se ve en la línea de la compuerta (`runly-edge.mjs`), no con un arranque completo del host.

## 15. Contraste con la especificación F04 de F03-E y propuesta para F04-B

`docs/RUNLY_F04_DEVICE_HUB_SPEC.md` hablaba de USB RAW, TCP 9100, serie y cajón en F04a. F04-A del encargo cubre solo Windows/spooler. Ajuste: la **red (TCP 9100)**, **Bluetooth** y **serie** pasan a F04-B, el **cajón** a F04-B o F04-C junto con el contrato de efecto físico no repetible, y los **lectores** a F04-C. La especificación original queda como referencia; su "roles lógicos" se cumple hoy con un único rol, `receipt_printer`. Se mantiene el principio de que las rutas, puertos y direcciones nunca vienen de la interfaz.

Propuesta F04-B (solo con autorización): adaptador TCP 9100 con lista cerrada de destinos de la LAN configurados por un supervisor (resolución y redirecciones controladas), cajón de dinero por pulso de impresora con sesión de caja abierta y auditoría, exportación del diagnóstico, y una prueba con impresora física si se autoriza el hardware.
