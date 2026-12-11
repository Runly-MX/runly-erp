# F04-B - Impresión avanzada, LAN, Bluetooth Classic y cajón de dinero (Device Hub)

Fecha: 2026-12-10. SHA inicial: `0cf9cbdef`. SHA final de código: `b2041b2a9` (el último commit, `ec8c6438a`, solo agrega una variante a la sonda WebView2). Todo local, sin push, sin despliegue, sin publicación.

Commits propios: `fbff7e148` (backend: registro de dispositivos, propósitos, transporte TCP/COM, cajón, migración 14), `3a1a0308a` (pantalla Device Hub, laboratorio integrado 31/31, pruebas de actualización v12/v13), `26ed66412` (cajón frente a la autoridad comercial: Edge, respuesta perdida, ack viejo, consolidación, contingencia), `b2041b2a9` (laboratorio de rendimiento release), `ec8c6438a` (sonda WebView2 con variante segura).

## 1. Dictámenes

| Área | Dictamen | Base |
|---|---|---|
| Regresiones F04-A | APTO | `device-hub-lab` (F04-A) y `cargo test` completo en verde |
| Impresión Windows (GDI y spooler RAW) | APTO CON CONDICIONES | Spooler real hacia una impresora `nul:`; sin papel físico |
| ESC/POS | APTO CON CONDICIONES | Bytes verificados contra receptor; sin impresora física |
| Ethernet / Wi-Fi (RAW TCP) | APTO CON CONDICIONES | Receptor TCP controlado de laboratorio; sin impresora de red real |
| Bluetooth Classic | APTO CON CONDICIONES (solo software) | Adaptador COM simulado; ningún Bluetooth físico |
| Bluetooth LE | NO IMPLEMENTADO | No se muestra como funcional |
| Varias impresoras, propósitos, alterna | APTO | Lab F04-B (B, L, M, X) y `device_registry.rs` |
| Perfiles | APTO CON CONDICIONES | Perfiles declarativos; ningún modelo certificado |
| Cajón (apertura automática y manual) | APTO CON CONDICIONES | Pulso `ESC p` verificado en el receptor; sin cajón eléctrico real |
| Idempotencia física del cajón | APTO | Índice único AUTO por dispositivo/disparador/referencia; doble Enter, reimpresión y recuperación sin segundo pulso |
| Seguridad (TCP, permisos, registros) | APTO CON CONDICIONES | Ver sección 6; RAW TCP sin cifrado ni autenticación del dispositivo |
| Interfaces | APTO | Pantalla en cuatro secciones + asistente de tres modos |
| SDK | APTO CON CONDICIONES | Contrato cerrado sin cambios; sin consumidor real fuera del POS |
| POS independiente | APTO | Labs receipt, refund, till, pos, https, F04-B |
| Edge permanente / híbrido | APTO CON CONDICIONES | `edge-hybrid-pos-lab` PASS; `edge-pos-lab` FALLA solo B3-19 (abierto); cajón vs Edge cubierto por prueba Rust |
| Contingencia autorizada | APTO CON CONDICIONES | Solo prueba Rust (`drawer_edge.rs`), no laboratorio |
| Rendimiento | APTO | p95 de confirmación comercial 6.6-10.2 ms con impresión automática (referencia 300 ms) |
| Hardware físico | NO APTO | No hubo hardware |
| Cierre de F04-B | APTO CON CONDICIONES | Criterios de la sección 12 cumplidos con evidencia de software/receptor |
| Inicio de F04-C | APTO CON CONDICIONES, solo con autorización | Propuesta en la sección 13 |
| Producción | NO APTO | Sin hardware, sin firma, B3-19 abierto |

## 2. Arquitectura

Todo vive dentro del runtime nativo (`apps/local-runtime/src-tauri`); no hay servicio nuevo.

- `store/devices.rs`: registro (máx. 8 impresoras y un cajón por terminal), propósitos, impresora alterna manual, reasignación, bitácora de acciones de cajón y diagnóstico saneado.
- `transport.rs`: política de destino TCP, envío TCP, sondeo, puertos COM y simulación de laboratorio.
- `print.rs`: `net_dispatch` para `ESCPOS_TCP` y `ESCPOS_COM`, junto a `WINDOWS_GDI` y `ESCPOS_RAW`.
- `commands.rs` / `pos_docs.rs`: acciones del Hub (`deviceSave`, `probe`, `ports`, `drawerOpen`, `roleSet`, `reassign`, `actionsList`, `actionResolve`, `diagnosticsExport`, `actionsFlush`).
- `ui/devices-hub.js`: pantalla con Impresoras, Cajones de dinero, Trabajos e incidencias y Diagnóstico.

## 3. Migración 14

`014_device_registry.sql`: tablas `device`, `device_role`, `device_action`; `print_job` gana `device_id` y `replaces_job`. Las migraciones previas no se tocan. Prueba `upgrade_f04b.rs`: v12 y v13 con datos reales de laboratorio (ventas, movimiento de caja, trabajos, configuración previa) llegan a v14 sin perder folios, dinero ni trabajos. El reintento de un dispositivo inexistente en esquemas antiguos se tolera (`drawer_get`). No se borró ninguna base. Limitación: el caso v12 no incluye una devolución.

## 4. Transportes y estados

| Adaptador | Transporte | Evidencia en esta fase |
|---|---|---|
| `WINDOWS_GDI` | Windows (GDI) | F02-D; intacto |
| `ESCPOS_RAW` | Cola del spooler RAW | Spooler real hacia `nul:` |
| `ESCPOS_TCP` | LAN, puertos 9100-9109 | Receptor TCP controlado |
| `ESCPOS_COM` | Bluetooth Classic por puerto COM virtual | Simulación de software |

Estados de trabajo: QUEUED, SENDING, SUBMITTED ("aceptado por el transporte", nunca "impreso"), FAILED, UNKNOWN, CANCELLED, PRINTED_CONFIRMED (confirmación visual humana). Alcanzable, enviado y confirmado físicamente son tres cosas distintas en la interfaz. Códigos inciertos (escritura parcial, timeout de escritura, enlace perdido tras escribir, timeout del spooler) llevan a UNKNOWN; fallos ciertos (conexión rechazada, timeout de conexión, puerto no abierto) a FAILED. UNKNOWN nunca se reenvía solo: exige resolución humana autorizada. Cambiar de impresora no crea venta nueva ni consume folio; un UNKNOWN debe resolverse antes de reasignar (`RESOLVE_FIRST`).

## 5. Cajón de dinero

- Pulso `ESC p pin t1 t2` acotado por el perfil; solo `text-80` no lo permite.
- La intención durable se escribe en la misma transacción comercial: venta en efectivo confirmada, resultado de Edge con ack verificado (solo si la venta está dentro de 90 s), devolución confirmada, entrada/salida de caja. El pulso físico sale después del commit, en `actionsFlush`.
- Bajo Edge nada se encola hasta el ack verificado; en contingencia abre al momento de la venta. Una respuesta perdida no abre antes ni dos veces; un ack viejo no abre.
- Estados: QUEUED, SENDING, DELIVERED ("comando enviado", nunca "abierto"), CONFIRMED (persona), FAILED, UNKNOWN, CANCELLED. Resolver DELIVERED/UNKNOWN exige supervisor.
- Apertura manual: permiso `cash.movement`, motivo de 3 a 120 caracteres, aprobador distinto con PIN cuando el cajón lo exige, turno de caja abierto, idempotente por id de solicitud, sin movimiento financiero, auditada. Nunca afirma que el cajón se abrió.

## 6. Seguridad

- Destino TCP: solo IP privadas de LAN, puertos 9100-9109, todas las direcciones resueltas validadas, IP fijada al guardar y nunca re-resuelta, mutex por destino, transporte de solo escritura sin proxy. La resolución DNS ocurre fuera del bloqueo del runtime. Loopback solo con `LAB_OVERRIDES` (compilación de depuración o característica `lab`); el producto distribuible lo rechaza.
- Negativos probados: dirección pública, puerto fuera de rango, resolución mixta, destino distinto del validado, dispositivo de otra terminal, configuración cambiada durante un trabajo.
- `probe` y `ports` exigen `printer.manage`; resolver acciones de cajón exige supervisor.
- Registros y diagnóstico exportado: solo configuración, estados, conteos de bytes y SHA-256; sin texto de recibo, PIN, motivos tecleados ni direcciones IP.
- Límite documentado: RAW TCP no cifra ni autentica el dispositivo; cualquier equipo de la LAN en ese puerto puede recibir los bytes.

## 7. Integración comercial

Verificada en POS independiente (labs), Edge híbrido (`edge-hybrid-pos-lab`) y por prueba Rust para ack histórico, respuesta perdida, consolidación y contingencia (`drawer_edge.rs`). Ningún resultado de impresión o de cajón crea venta, pago, folio ni movimiento (Z2/Z3).

## 8. Laboratorios y tipo de evidencia

| Laboratorio | Resultado (2026-12-10) | Evidencia |
|---|---|---|
| `device-hub-f04b-lab` | OK, 31/31 | Binario POS real por interfaz; receptor TCP; COM simulado |
| `device-hub-f04b-perf-lab` | OK | Binario release-lab |
| `device-hub-lab` (F04-A) | OK | Binario POS real |
| receipt, refund, till, pos, https | PASS | Binario POS real |
| `edge-hybrid-pos-lab` | PASS | Edge híbrido |
| `edge-pos-lab` | FAIL solo en B3-19 | Resto de pasos OK |
| `cargo test` completo | OK | Incluye `device_registry`, `device_hub`, `upgrade_f04b`, `drawer_edge` |
| Pruebas `local-identity` | 45/45 | Contrato SDK |
| `eslint .` y `build:web` | OK | |

Separación de evidencia: bytes en receptor TCP controlado; COM simulado (evidencia de software, no Bluetooth físico); spooler real hacia `nul:`; hardware físico: ninguno. Los scripts viven en `apps/local-runtime/scripts/`.

## 9. Rendimiento (binario release-lab, SHA `2820aee3d8d8a82f`, receptor en loopback)

| Medición | n | p50 ms | p95 ms | máx ms |
|---|---|---|---|---|
| Confirmación sin impresión | 40 | 5.0 | 7.1 | 8.2 |
| Confirmación con impresión AUTO (sumidero RAW) | 40 | 5.2 | 6.6 | 7.4 |
| Confirmación con AUTO LAN y cajón | 40 | 6.6 | 10.2 | 10.6 |
| Encolar | 30 | 3.7 | 4.3 | - |
| Vista previa | 20 | 3.2 | 4.1 | - |
| Reclamar, generar y enviar por TCP | 30 | 24.7 | 30.3 | - |
| Spooler RAW (`nul:`) | 20 | 40.8 | 49.5 | - |
| Apertura manual de cajón, extremo a extremo | 20 | 60.8 | 63.2 | - |

La transmisión física queda fuera de la confirmación financiera (referencia 300 ms p95). Medido en loopback, no en red real.

## 10. Capturas

Las capturas del laboratorio F04-B (tema claro y oscuro) se generan en `%TEMP%\f04b-shots` al ejecutar el laboratorio; no se versionan.

## 11. Matriz de compatibilidad

| Capa | Protocolo | Adaptador | Prueba de software | Transporte real | Receptor controlado | Spooler real | Hardware físico | Certificación de modelo |
|---|---|---|---|---|---|---|---|---|
| Windows GDI | Spooler | Sí | Sí | Sí | n/a | Parcial (`nul:`) | No | No |
| ESC/POS RAW spooler | ESC/POS | Sí | Sí | Sí | n/a | Sí (`nul:`) | No | No |
| LAN RAW TCP | ESC/POS | Sí | Sí | Sí (loopback) | Sí | n/a | No | No |
| Bluetooth Classic | ESC/POS | Sí (COM) | Sí | No | No | n/a | No | No |
| Bluetooth LE | - | No | No | No | No | n/a | No | No |
| Cajón por impresora | Pulso `ESC p` | Sí | Sí | Sí | Sí (pulso) | n/a | No | No |

Hardware de referencia para una certificación futura (no se compra nada): una impresora térmica de 80 mm con Ethernet y puerto RJ11 de cajón, una de 58 mm con Bluetooth Classic, y un cajón con pulso de 12 V o 24 V. No se afirma compatibilidad eléctrica de cajones.

## 12. Cierre y criterios

Demostrado desde el binario Windows real: varias impresoras, LAN con transporte controlado, propósitos, recuperación segura de fallos, apertura automática autorizada del cajón, apertura manual supervisada, sin aperturas duplicadas, ventas/dinero/inventario/folios conservados, compatibilidad con modos comerciales, migraciones y regresiones. Alcance honesto: sin hardware físico, Bluetooth solo simulado, contingencia solo por prueba Rust.

## 13. Riesgos, bloqueos y propuesta F04-C

- B3-19 / S8 (tráfico externo del navegador embebido): sigue ABIERTO. Dos sondas de 90 s dieron resultados opuestos (en la primera, `safe` mostró 1 conexión y `hardened` 0; en la segunda, `safe` 0 y `hardened` 1): el tráfico es intermitente y no depende del conjunto de argumentos. Los argumentos que lo suprimirían de forma fiable desactivan red en segundo plano y actualización de componentes, así que no se integraron. `edge-pos-lab` lo sigue reportando. S8 no se ha vuelto a medir de forma independiente.
- Autorización de resolver trabajos de impresión sigue en `receipt.read` (comportamiento F04-A); solo las acciones de cajón exigen supervisor.
- SDK: el contrato no expone cajón ni reasignación; no hay consumidor real fuera del POS. Añadirlo sería parte de F04-C.
- `B.stop()` imprimió una vez `LAB_CONTAINER_CLEANUP_FAILED` (limpieza del laboratorio).
- Propuesta F04-C (solo con autorización): lectores de código de barras configurables, operación de cajón y reasignación en el contrato SDK con permisos, resolución de trabajos con supervisor, prueba de contingencia en laboratorio, y certificación con hardware físico.
