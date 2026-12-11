# F04-B - Impresión avanzada, LAN, Bluetooth Classic y cajón de dinero (Device Hub)

Fecha de cierre: 2026-12-11. SHA inicial: `0cf9cbdef`. SHA final de código: `d48f76adf`. Todo local: sin push, sin despliegue, sin publicación, sin migraciones a bases compartidas, sin cambios globales de Windows, sin controladores instalados y sin hardware ajeno.

## Commits

| Commit | Contenido |
|---|---|
| `fbff7e148` | Backend: registro de dispositivos, propósitos, transporte TCP/COM, cajón, migración 14 |
| `3a1a0308a` | Pantalla Device Hub, laboratorio integrado, pruebas de actualización v12/v13 |
| `26ed66412` | Cajón frente a la autoridad comercial (Edge, respuesta perdida, ack viejo, consolidación, contingencia), prueba Rust |
| `b2041b2a9` | Laboratorio de rendimiento release |
| `ec8c6438a` | Sonda WebView2 con variante segura |
| `74415e286` | Primer borrador de este informe y anexo 40 |
| `8c542ae82` | Autorización de trabajos de impresión: supervisor para UNKNOWN y "no salió", reenvío como trabajo nuevo enlazado, pruebas negativas |
| `191554e86` | Contingencia integrada en el binario release-lab bajo Edge híbrido (HP1-HP3) |
| `d48f76adf` | Arnés de laboratorio: espera la eliminación del contenedor `--rm` (antes un lab aprobado salía con `LAB_CONTAINER_CLEANUP_FAILED`) |

## 1. Dictámenes

| Capacidad | Dictamen | Base |
|---|---|---|
| Regresiones F04-A | APTO | `device-hub-lab` 20/20 y `cargo test` completo |
| Impresión Windows (GDI y spooler RAW) | APTO CON CONDICIONES | Spooler real hacia una impresora con puerto `nul:`; sin papel |
| ESC/POS | APTO CON CONDICIONES | Bytes verificados contra receptor; sin impresora física |
| Ethernet / Wi-Fi (RAW TCP) | APTO CON CONDICIONES | Receptor TCP controlado en loopback; sin impresora de red real |
| Bluetooth Classic (COM) | APTO CON CONDICIONES, solo software | Puerto COM simulado; ningún Bluetooth físico |
| Bluetooth LE | NO SOPORTADO | No se implementa ni se muestra |
| Varias impresoras, propósitos, alterna manual | APTO | Lab F04-B y `device_registry.rs` |
| Perfiles | APTO CON CONDICIONES | Declarativos; ningún modelo certificado |
| Cajón (automático y manual) | APTO CON CONDICIONES | Pulso `ESC p` en el receptor; sin cajón eléctrico |
| Idempotencia física del cajón | APTO | Doble Enter, reimpresión, recuperación y consolidación sin segundo pulso |
| Autorización de trabajos y acciones | APTO | Sección 6; comprobado en Rust, comando nativo y laboratorio |
| Seguridad de transporte | APTO CON CONDICIONES | RAW TCP sin cifrado ni autenticación del dispositivo |
| Interfaces | APTO | Cuatro secciones + asistente; aviso de supervisor en resoluciones |
| SDK | APTO CON CONDICIONES | Contrato cerrado sin operaciones nuevas; sin consumidor real fuera del POS |
| POS independiente | APTO | receipt, refund, till, pos, https, F04-A, F04-B |
| Edge híbrido | APTO | `edge-hybrid-pos-lab` 18/18 |
| Edge permanente | APTO CON CONDICIONES | `edge-pos-lab` 48/49: único fallo B3-19 (abierto) |
| Contingencia autorizada con Device Hub | APTO CON CONDICIONES | HP1-HP3 en el binario real con receptor controlado; sin hardware |
| Rendimiento | APTO | p95 de confirmación 6.6-9.3 ms (referencia 300 ms) |
| B3-19 / S8 (tráfico del navegador embebido) | ABIERTO | Sección 9; no se declara aislamiento de red |
| Hardware físico | NO APTO | No hubo hardware |
| Cierre de F04-B | APTO CON CONDICIONES | Todo lo pedido con evidencia de software y receptor; hardware y B3-19 pendientes |
| Inicio de F04-C | APTO CON CONDICIONES, solo con autorización explícita | Sección 13 |
| Piloto y producción | NO APTO | Sin hardware, sin firma de código, B3-19 abierto |

## 2. Arquitectura

Todo vive dentro del runtime nativo (`apps/local-runtime/src-tauri`); no hay servicio nuevo.

- `store/devices.rs`: registro (máx. 8 impresoras y un cajón por terminal), propósitos, alterna manual, `job_replace` (reasignar o reenviar), bitácora de acciones de cajón y diagnóstico saneado.
- `transport.rs`: política de destino TCP, envío TCP, sondeo, puertos COM y simulación de laboratorio.
- `print.rs`: `net_dispatch` para `ESCPOS_TCP` y `ESCPOS_COM`, junto a `WINDOWS_GDI` y `ESCPOS_RAW`.
- `pos_docs.rs` / `commands.rs`: conjunto cerrado de acciones (`deviceSave`, `probe`, `ports`, `drawerOpen`, `roleSet`, `reassign`, `retry`, `resolve`, `actionsList`, `actionResolve`, `diagnosticsExport`, `actionsFlush`).
- `ui/devices-hub.js` y `ui/docs.js`: pantallas; no deciden nada, muestran lo que Rust devuelve.

## 3. Migraciones

Solo `014_device_registry.sql` (tablas `device`, `device_role`, `device_action`; `print_job` gana `device_id` y `replaces_job`). El cierre no agrega migraciones: la autorización y el reenvío reutilizan `replaces_job` y `resolved_by`. Prueba `upgrade_f04b.rs`: v12 y v13 con datos reales de laboratorio llegan a v14 sin perder folios, dinero ni trabajos. Limitación: el caso v12 no incluye una devolución. Ninguna base compartida se tocó.

## 4. Transportes y estados

| Adaptador | Transporte | Evidencia |
|---|---|---|
| `WINDOWS_GDI` | Windows (GDI) | F02-D; intacto |
| `ESCPOS_RAW` | Cola del spooler RAW | Spooler real hacia `nul:` |
| `ESCPOS_TCP` | LAN, puertos 9100-9109 | Receptor TCP controlado |
| `ESCPOS_COM` | Bluetooth Classic por puerto COM virtual | Simulación de software |

Estados de trabajo: QUEUED, SENDING, SUBMITTED ("aceptado por el transporte", nunca "impreso"), FAILED, UNKNOWN, CANCELLED, PRINTED_CONFIRMED (confirmación visual de una persona). Fallos inciertos (escritura parcial, timeout de escritura, enlace perdido tras escribir, timeout del spooler, proceso caído al enviar) llevan a UNKNOWN; fallos ciertos (conexión rechazada, timeout de conexión, puerto no abierto) a FAILED. UNKNOWN nunca se reenvía solo.

## 5. Cajón de dinero

- Pulso `ESC p pin t1 t2` acotado por el perfil; `text-80` no lo permite.
- La intención durable se escribe en la misma transacción comercial (venta en efectivo, ack de Edge verificado dentro de 90 s, devolución confirmada, entrada/salida de caja). El pulso sale después del commit, en `actionsFlush`.
- Bajo Edge nada se encola hasta el ack verificado; en contingencia abre al momento de la venta. Una respuesta perdida no abre antes ni dos veces; un ack viejo no abre.
- Estados: QUEUED, SENDING, DELIVERED ("comando enviado", nunca "abierto"), CONFIRMED, FAILED, UNKNOWN, CANCELLED.
- Apertura manual: `pos.cash.movement`, motivo de 3 a 120 caracteres, aprobador distinto con PIN cuando el cajón lo exige, caja abierta, idempotente por id de solicitud, sin movimiento financiero, auditada.

## 6. Permisos (cierre de la observación sobre `receipt.read`)

Antes, `pos.receipt.read` bastaba para resolver cualquier trabajo, incluso uno de resultado desconocido, y "no salió" devolvía el mismo trabajo a FAILED para reenviarlo. Ahora, con el sistema de permisos existente (sin capacidades nuevas en el grant):

| Acción | Requisito (Rust) |
|---|---|
| Consulta (trabajos, historial, dispositivos, acciones) | `pos.receipt.read` lectura |
| Confirmación visual: SUBMITTED a PRINTED_CONFIRMED | `pos.receipt.read` escritura |
| Resolver un UNKNOWN (salió, no salió, cancelar) | Supervisor: el usuario con `device.recover`, o un supervisor distinto que prueba su PIN en esa llamada (`device.recover` + `pos.receipt.read`) |
| Declarar "no salió" un trabajo SUBMITTED | Supervisor (mismo mecanismo) |
| Reenvío tras una incidencia (`retry`) o a la alterna (`reassign`) | `pos.receipt.read` escritura, y solo desde FAILED/QUEUED o desde un trabajo que un supervisor cerró como RESOLVED_NOT_PRINTED; UNKNOWN exige resolver primero |
| Reimpresión de una copia desde el historial | `pos.receipt.read` escritura; marcada COPIA con quién y cuándo, auditada (sin cambio respecto a F02-D) |
| Página de prueba | `pos.printer.manage`; su operador resuelve sin supervisor (no es un documento) |
| Resolver acciones de cajón DELIVERED/UNKNOWN | Supervisor (propio o PIN de otro supervisor) |
| Configurar, sondear, listar puertos, diagnóstico | `pos.printer.manage` |

Reglas: resolver nunca imprime. "No salió" cierra el trabajo (CANCELLED, `RESOLVED_NOT_PRINTED`); el reenvío es un trabajo nuevo con `replaces_job` apuntando al anterior, uno solo por trabajo (`ALREADY_REPLACED`), sin venta, pago, folio ni movimiento nuevos. `resolved_by` registra al supervisor que decidió; la auditoría guarda al operador (`print-resolve`) y al aprobador (`print-resolve-approved` / `drawer-resolve-approved`). Los trabajos de otra terminal no existen para esta (`JOB_NOT_FOUND`). Las mismas reglas están en el almacén (`print_resolve`, `job_replace`) y en el comando nativo; la interfaz solo pide el PIN cuando Rust responde `SUPERVISOR_REQUIRED`.

Pruebas negativas:

- Rust (`device_registry.rs`, `resolving_an_uncertain_print_needs_a_supervisor_and_a_resend_is_a_new_linked_job`): operador con lectura no resuelve ni cancela un UNKNOWN ni lo reenvía; otra terminal no lo alcanza; resolución por supervisor; resolución repetida rechazada; el trabajo cerrado no se vuelve a enviar; reenvío único y enlazado; sin efectos comerciales; `resolved_by` y la fila conservados.
- Laboratorio F04-B, paso U2b (binario POS real): cajero rechazado con `SUPERVISOR_REQUIRED` para NOT_PRINTED y CANCEL; PIN de supervisor erróneo rechazado (`APPROVER_PIN`); usuario sin `receipt.read` no resuelve ni reenvía (`CAPABILITY_DENIED`); PIN correcto cierra el trabajo y registra al supervisor; segunda resolución rechazada; ningún receptor recibió bytes al resolver.
- Laboratorio F04-A, pasos F4 y F5; receipt lab, paso U2 (la pantalla pide el supervisor antes de confirmar un UNKNOWN).

## 7. Integración comercial y contingencia

Ningún resultado de impresión o de cajón crea venta, pago, folio ni movimiento. Contingencia integrada (`edge-hybrid-pos-lab`, binario release-lab, Edge híbrido real, receptor TCP controlado en loopback):

- HP1: con el Edge caído y la contingencia activada por PIN de supervisor, un supervisor configura en la caja 1 una impresora LAN para ventas, impresión AUTO y un cajón asociado (cajón desde la pantalla Device Hub, impresora con los comandos del Hub).
- HP2: venta en efectivo desde la pantalla con doble Enter: una venta CONFIRMED_LOCAL, exactamente un pulso, el comprobante (su folio) llegó una vez al receptor, trabajo SUBMITTED.
- HP3: el Edge vuelve (EDGE_RESTORED), consolida y la central aplica la venta una vez; tras dos `actionsFlush` siguen un pulso, un comprobante, un trabajo y una acción para esa venta.

La prueba Rust `drawer_edge.rs` sigue cubriendo ack histórico y respuesta perdida, que el laboratorio no reproduce.

## 8. Laboratorios y regresiones (2026-12-11, secuenciales, binarios del código final)

Binarios reconstruidos tras el último cambio de código: debug `target-pos` y release-lab (SHA-256 `66d4383b9b8e06c7...`). Esquema v14 sin cambios. Ningún laboratorio corrió en paralelo con otro.

| Prueba | Resultado |
|---|---|
| `cargo test` completo | 113 aprobadas, 0 fallidas, 6 ignoradas (benchmarks y pruebas de spooler marcadas `#[ignore]`, no cuentan como aprobadas) |
| `receipt-lab` | 21/21 |
| `refund-lab` | 21/21 |
| `till-lab` | 31/31 |
| `pos-lab` | 57/57 |
| `https-lab` | 21/21 |
| `edge-pos-lab` | 48/49: FALLA B3-19 (conexión IPv6 externa de `msedgewebview2.exe`); resto OK |
| `edge-hybrid-pos-lab` | 18/18 (incluye HP1-HP3) |
| `device-hub-lab` (F04-A) | 20/20 |
| `device-hub-f04b-lab` | 32/32 |
| `device-hub-f04b-perf-lab` | OK (PF1, PF2) |
| `local-identity` (contrato SDK) | 45/45 |
| `build:web` (`apps/desktop`) | OK |
| `eslint .` | OK |

Notas: el primer intento del receipt lab salió con código 1 por la carrera de limpieza del contenedor (todas sus comprobaciones aprobadas); se corrigió el arnés (`d48f76adf`) y se repitió completo. El primer intento del refund lab no arrancó porque otra sesión tenía a medias la eliminación de `packages/sdk/src/domains/games.js`; se repitió cuando el SDK volvió a cargar. El primer intento del híbrido falló solo en HP3 por una consulta mal escrita del laboratorio (campo inexistente); se corrigió y se repitió completo. `build:web` y `eslint` corrieron con cambios en staging de otra sesión presentes en el árbol.

Tipos de evidencia: bytes en receptor TCP controlado; COM simulado (software); spooler real hacia `nul:`; hardware físico: ninguno.

## 9. WebView2 (B3-19 / S8)

Tres ejecuciones de la sonda (`webview2-egress-probe.mjs`, 90 s por variante, registro release-lab en reposo detrás de un proxy que niega todo):

| Ejecución | `lab` (sin argumentos) | `safe` | `hardened` |
|---|---|---|---|
| 1 (2026-12-10) | - | 1 conexión directa | 0 |
| 2 (2026-12-10) | - | 0 | 1 |
| 3 (2026-12-11) | 0 | 2 (IPv6 :443, proceso navegador) | 1 (IPv6 :443) |

Diferencias: `safe` conserva red en segundo plano, actualizador de componentes y listas de seguridad, y solo apaga informes de fiabilidad, pings, sincronización, DoH y funciones de Edge sin uso; `hardened` además desactiva red en segundo plano y el actualizador de componentes. En las dos variantes el proxy recibió y negó peticiones a dominios de configuración de Edge. Conclusión: el tráfico es intermitente y ninguna variante lo elimina de forma fiable; `hardened` tampoco. No se integró ningún argumento en el producto (los de `hardened` apagan mecanismos de actualización y seguridad, y los de `safe` no demostraron efecto). B3-19/S8 siguen ABIERTOS, las comprobaciones existentes se conservan (`edge-pos-lab` lo sigue reportando) y no se declara aislamiento de red. No bloquea el cierre de Device Hub.

## 10. Rendimiento (2026-12-11, binario release-lab `66d4383b9b8e06c7`, receptor TCP en loopback)

Condiciones: Windows 11 Home, misma máquina, PostgreSQL desechable en Docker local, sin otro laboratorio en curso. Confirmación comercial, encolado y transmisión física se miden por separado.

| Medición | n | p50 ms | p95 ms | máx ms |
|---|---|---|---|---|
| Confirmación sin impresión | 40 | 4.9 | 6.6 | 8.6 |
| Confirmación con impresión AUTO (sumidero RAW) | 40 | 4.8 | 6.8 | 7.3 |
| Confirmación con AUTO LAN e intención de cajón | 40 | 6.5 | 9.3 | 11.5 |
| Encolar | 30 | 3.7 | 4.4 | 4.5 |
| Vista previa | 20 | 3.0 | 4.0 | 4.0 |
| Reclamar, generar y enviar por TCP | 30 | 15.4 | 29.5 | 43.3 |
| Spooler RAW (`nul:`) | 20 | 52.1 | 66.5 | 66.5 |
| Apertura manual de cajón, extremo a extremo | 20 | 46.7 | 72.9 | 72.9 |
| Reasignar | 10 | 3.9 | 7.0 | 7.0 |
| Resolver | 10 | 5.5 | 6.5 | 6.5 |

La transmisión queda fuera de la confirmación (referencia 300 ms p95). Los tiempos de TCP son de un receptor de laboratorio en loopback, no de una impresora: no se atribuyen a ningún modelo ni a una red real. Las mediciones del 2026-12-10 (binario anterior) quedan sustituidas por estas.

## 11. SDK y compatibilidad

- El contrato `packages/local-identity/src/device-hub.js` sigue cerrado: las mismas nueve operaciones, sin cajón ni reasignación (eliminados del borrador por falta de un diseño de autorización). Solo se añadió un comentario: `resolveJob` cubre la confirmación visual; UNKNOWN y "no salió" exigen además supervisor en el runtime nativo.
- Bluetooth Classic funciona solo como puerto COM virtual de Windows (SPP); la evidencia es un adaptador COM simulado.
- Bluetooth LE: no soportado.
- No hay consumidores reales del contrato fuera del POS.
- Ningún modelo de impresora ni cajón está certificado físicamente.

## 12. Matriz de compatibilidad

| Capa | Protocolo | Adaptador | Prueba de software | Transporte real | Receptor controlado | Spooler real | Hardware físico | Certificación de modelo |
|---|---|---|---|---|---|---|---|---|
| Windows GDI | Spooler | Sí | Sí | Sí | n/a | Parcial (`nul:`) | No | No |
| ESC/POS RAW spooler | ESC/POS | Sí | Sí | Sí | n/a | Sí (`nul:`) | No | No |
| LAN RAW TCP | ESC/POS | Sí | Sí | Sí (loopback) | Sí | n/a | No | No |
| Bluetooth Classic (COM) | ESC/POS | Sí | Sí (simulado) | No | No | n/a | No | No |
| Bluetooth LE | - | No | No | No | No | n/a | No | No |
| Cajón por impresora | Pulso `ESC p` | Sí | Sí | Sí | Sí (pulso) | n/a | No | No |

Hardware de referencia para una certificación futura (no se compra nada): impresora térmica de 80 mm con Ethernet y puerto RJ11 de cajón, una de 58 mm con Bluetooth Classic, y un cajón de 12 V o 24 V. No se afirma compatibilidad eléctrica de cajones.

## 13. Riesgos, bloqueos y propuesta F04-C

- B3-19 / S8: ABIERTO (sección 9). Bloquea piloto y producción, no el cierre funcional de F04-B.
- Sin hardware físico: papel, corte, QR, pulso eléctrico real y Bluetooth real sin probar.
- RAW TCP no cifra ni autentica la impresora: cualquier equipo de la LAN en ese puerto puede recibir los bytes.
- Los supervisores se identifican por id + PIN tecleados en la pantalla (mismo mecanismo que descuentos y devoluciones).
- La interfaz no indica cuándo un trabajo RESOLVED_NOT_PRINTED ya se reenvió; el runtime rechaza el segundo (`ALREADY_REPLACED`).
- Propuesta F04-C (solo con autorización explícita): lectores de código de barras configurables; diseño de autorización para exponer cajón y reasignación en el SDK; certificación con hardware físico (impresora LAN, impresora Bluetooth Classic, cajón); seguimiento de B3-19 con una política de WebView2 administrada por la organización en lugar de argumentos de línea de comandos.
