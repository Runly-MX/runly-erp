# Runly POS F02-C: cobro offline en efectivo, sesiones de caja y confirmación atómica

Fecha: 2026-12-06. SHA inicial: `6c9db4d6a` (cierre de F02-B). SHA final: el commit que contiene este informe (`git log -1 -- docs/RUNLY_POS_F02C_PAYMENTS_CASH_SESSIONS.md`); último commit de código antes del informe: `161cb3b21`. Commits propios: `8ed10d255`, `fdd46684c`, `58a5b914c`, `161cb3b21` y el de este informe (`git log --grep "F02-C"`). Entre ellos hay commits ajenos de MirAI/Home (`d41631fd7`, `3c89a5049`, `22bcce880`) que no forman parte de la fase.

Sin push, sin despliegue, sin publicar paquetes, imágenes ni instaladores, sin tocar bases reales ni VPS. Todas las ventas de esta fase son **ventas de laboratorio con datos sintéticos**: una venta "confirmada en esta terminal" (`CONFIRMED_LOCAL`, sincronización `PENDING_SYNC`) **no** es una venta consolidada en el servidor. La consolidación es F02-E y no existe todavía. El cobro offline **no** está habilitado en producción: el binario POS sigue siendo una compilación de laboratorio (`RUNLY_LR_APP_ID=runly.pos`), con aviso visible en la interfaz.

Leyenda de estado usada en todo el documento:

- **Probado**: implementado y probado (prueba Rust sobre SQLite real y/o laboratorio integrado con el binario real).
- **Sin prueba integrada**: implementado, solo con prueba de motor.
- **Diseñado**: contrato o decisión escrita, sin implementación.
- **Pendiente**: no hecho.
- **Bloqueado**: no se puede hacer dentro del alcance autorizado.

## 1. Dictámenes

| Área | Dictamen | Fundamento |
|---|---|---|
| Autoridad de caja | APTO | Una sesión viva por terminal (índice único parcial en SQLite); el servidor rechaza con 409 una sesión en línea en una terminal con serie emitida por dispositivo (prueba API + laboratorio A1) |
| Apertura offline | APTO | Desde la UI con fondo inicial; repetición idempotente por `opId`; segunda apertura rechazada (T2, T3) |
| Sesiones | APTO | OPEN, CLOSING, CLOSED, RECONCILIATION_REQUIRED con transiciones en Rust y triggers que impiden reabrir o borrar |
| Motor de cobro | APTO CON CONDICIONES | Solo efectivo y un solo pago por venta; ver sección 5 |
| Pago en efectivo | APTO | Entero en centavos, máximo 2 decimales, sin negativos; insuficiente rechazado sin registro (C1) |
| Cálculo de cambio | APTO | Rust, i128 en centavos; la vista previa de la UI coincide con el valor confirmado (C2, C6) |
| Confirmación atómica | APTO | Una sola transacción SQLite; inyección de fallos en 10 puntos y aborto real del proceso en cada uno: todo o nada (sección 9) |
| Durabilidad | APTO | WAL + `synchronous=FULL`; aborto real después del commit conserva la venta (F3); reinicio conserva sesión, ventas y consumo (R1) |
| Idempotencia | APTO | `attemptId` persistente; dos confirmaciones concurrentes dan una venta; mismo intento con otro importe = conflicto grave (I1, I2) |
| Consumo de existencias | APTO CON CONDICIONES | Reservas pasan a consumo local en la misma transacción (K1); la consolidación central es F02-E |
| Folios | APTO | Emitidos dentro de la transacción; un rollback no consume número; consecutivos sin huecos (jornada 10 000) |
| Movimientos de efectivo | APTO | Entrada con motivo; retiro con supervisor distinto y PIN; correcciones compensatorias; nunca se edita ni borra (M1) |
| Arqueo | APTO | Visible y ciego (por política del grant); denominaciones opcionales que deben sumar; recontar permitido |
| Corte | APTO | Snapshot `runly.cash-close/v1` con integridad; diferencia con motivo; supervisor si supera 50.00; incidencia de sobrante/faltante (X1) |
| Historial | APTO | Ventas por folio/fecha/operador, comprobante, movimientos, sesiones e incidencias (UI y comandos) |
| Snapshots de comprobantes | APTO CON CONDICIONES | Inmutables, sellados y con hash verificado; no hay impresión (F02-D) |
| Journal | APTO | `commerce.sale.commit` con envoltura v2 validada por el validador JS y SHA-256 del JSON canónico (C4) |
| Outbox | APTO CON CONDICIONES | Operaciones comerciales en PENDING y excluidas del `/sync/push` genérico (Y1); el protocolo de envío es F02-E |
| Recuperación | APTO CON CONDICIONES | Cobro interrumpido exige resolución explícita (F1, F2); tras una revocación los datos quedan en disco pero la exportación supervisada local no es posible (sección 13) |
| Protección financiera | APTO | Comprobantes, pagos, sesiones y movimientos sellados (AES-GCM); sin importes ni nombres en claro en `store.db`/WAL (G1) |
| Seguridad | APTO CON CONDICIONES | Capacidades nuevas en el grant; supervisor por PIN con bloqueo; retiro de claves de confianza sigue sin cablear (heredado) |
| Interfaz | APTO CON CONDICIONES | Bloqueo por PIN, cobro, administración de caja y atajos probados con teclado real; capturas claro/oscuro; sin lectores físicos ni revisión de accesibilidad automatizada en el runtime |
| Rendimiento | APTO CON CONDICIONES | Release medido sin conexión (sección 17); sin laboratorio HTTPS release (sección 17.3) |
| Windows | APTO CON CONDICIONES | Flujo completo en debug y release sobre el binario real; sin instalador ni prueba en otro equipo |
| Android | NO APTO | Sin cambios |
| Commerce PostgreSQL | APTO | `test-commerce-current-schema.mjs` 230 pasan, 0 fallan, 1 omitida (231; antes 229/0/1); `test-pos-commercial-postgres.mjs` 13/13 |
| Build web | APTO | `pnpm -C apps/desktop build:web` compila |
| Inicio de F02-D | APTO CON CONDICIONES | Sección 21 |

## 2. Arquitectura de cobro

Todo cálculo y decisión ocurre en Rust (`apps/local-runtime/src-tauri`); la interfaz muestra lo que el runtime devuelve. Comando nuevo `pos_till` con un conjunto cerrado de acciones:

| Acción | Capacidad (grant) | Intención |
|---|---|---|
| `current`, `movements`, `sessions`, `incidents`, `attempts`, `chargeStatus`, `sales`, `sale` | `pos.sale.create` | lectura |
| `open` | `pos.session.open` | creación |
| `movement` | `pos.cash.movement` (+ supervisor para retiros y correcciones) | creación |
| `count`, `resume`, `close` | `pos.session.close` (+ supervisor si la diferencia supera 50.00) | creación |
| `chargeBegin`, `charge`, `chargeAbandon` | `pos.sale.create` | creación |

Capacidades nuevas en `packages/local-identity/src/apps.js`, mapeadas a permisos existentes del servidor en `offline-device-service.js`: `pos.session.open` -> `pos.caja.operate`, `pos.session.close` -> `pos.caja.close`, `pos.cash.movement` -> `pos.cash.manage`. No se crearon permisos nuevos en el servidor.

Flujo: carrito preparado (F02-B, `READY_FOR_PAYMENT` con hash) -> `chargeBegin` registra un intento persistente (`charge_attempt`, STARTED) -> `charge` ejecuta la confirmación atómica -> el intento pasa a CONFIRMED y el carrito a PAID (final). Archivos: `src/store/sale.rs` (cobro), `src/store/till.rs` (caja), `src/pos.rs` (`pos_till`, compuertas), `src/store/sql/005_till.sql` (esquema).

## 3. Autoridad comercial

- Una terminal con serie activa `issuer=DEVICE` tiene su caja en el dispositivo. `pos-session-service.js` y `pos-recovery-sessions.js` rechazan abrir una sesión en línea en esa terminal (409, código `TERMINAL_DEVICE_AUTHORITY`). Probado: prueba unitaria nueva (9/9) y laboratorio A1 contra PostgreSQL real (terminal 1 rechazada, terminal 2 sin serie de dispositivo abre).
- En el dispositivo, `till_one_live(company_id, terminal_id) WHERE state IN ('OPEN','CLOSING')` impide dos sesiones vivas.
- Revocación: `apply_revocation` marca toda sesión viva como RECONCILIATION_REQUIRED; nada se borra.

## 4. Sesiones de caja

Estados: OPEN -> CLOSING (arqueo) -> CLOSED; OPEN/CLOSING -> RECONCILIATION_REQUIRED (revocación). CLOSING -> OPEN solo con `resume` (recontar). Trigger `till_closed_final`: una sesión CLOSED no cambia; `till_no_delete`: ninguna sesión se borra. Cuerpo sellado (fondo, denominaciones, arqueo, corte). Venta con la sesión en CLOSING: `SESSION_CLOSING` (X1). Venta sin sesión: `NO_OPEN_SESSION` (T1, X2).

## 5. Pagos

- Solo `CASH`, un pago por venta. `CARD`/`TRANSFER`: `PAYMENT_METHOD_UNAVAILABLE_OFFLINE`; más de un pago: `SPLIT_NOT_ENABLED` (I3). No hay simulación bancaria, ni PAN, ni CVV, ni autorizaciones.
- Importe: `cash_cents` rechaza más de 2 decimales, signos y exponentes. Recibido < total: `INSUFFICIENT_CASH`.
- El pago se registra como `{ method, applied, tendered, change, processedBy: "RUNLY_LOCAL_CASH" }`, sellado en `sale_payment`.
- Condición del dictamen: pagos divididos y otras formas de pago quedan diseñados (el contrato admite una lista) pero deshabilitados.

## 6. Movimientos de efectivo

Tipos: OPENING, SALE, IN, OUT, CORRECTION_IN, CORRECTION_OUT, REFUND_OUT (reservado, no usado). Reglas en Rust: motivo obligatorio; retiro y correcciones exigen supervisor distinto del operador con PIN correcto (mismo bloqueo que el inicio de sesión); un retiro no puede superar el efectivo esperado; una corrección exige `refMovementId` y es un asiento compensatorio (nada se edita); `op_id` único hace idempotente el reintento. Tabla `cash_movement` inmutable (triggers). Probado: M1 en laboratorio, `session_rules_movements_count_and_close` en Rust.

## 7. Arqueos y cierre ciego/visible

`count` registra el contado (opcionalmente por denominaciones, que deben sumar) y pasa a CLOSING; `resume` vuelve a OPEN para recontar. Cierre visible: el cajero ve el esperado. Cierre ciego: si el grant trae `posPolicy.cashClose = "BLIND"`, el esperado solo se muestra a supervisores hasta que se cuenta. Probado en Rust; el laboratorio usa la política visible (la política ciega todavía no se configura desde el servidor: Pendiente, F02-D/F05).

## 8. Cortes

`close` genera `runly.cash-close/v1`: fondo, ventas en efectivo y su número, entradas, retiros, correcciones, esperado, contado, diferencia, motivo, autorizador, con `integrity.payloadHash` (SHA-256 del JSON canónico). Diferencia distinta de cero exige motivo; mayor de 50.00 exige supervisor. Toda diferencia crea una incidencia `CASH_SURPLUS` o `CASH_SHORTAGE`. Un cierre repetido con el mismo `opId` devuelve el mismo corte; con otro, se rechaza. Operación `commerce.session.close` en el journal. Probado: X1, X2, E1 (cierre con autorización vencida) y Rust.

## 9. Confirmación atómica e inyección de fallos

`charge_confirm` abre una transacción IMMEDIATE y, en orden: verifica el intento (repetición o conflicto), el carrito READY, el hash, la revisión, que el recálculo coincida con el snapshot preparado, la sesión OPEN, la moneda, el pago; verifica que las reservas sigan siendo las preparadas y que el cupo siga válido; toma el folio (`folio_take`, dentro de la misma transacción); crea la identidad comercial, la venta con su comprobante sellado, el pago, el consumo de existencias, borra las reservas del carrito, registra el movimiento SALE, marca el carrito PAID y el intento CONFIRMED, y escribe journal + outbox (`journal_append`, misma transacción). Un solo `COMMIT`.

Inyección de fallos (solo compilaciones debug; en release `fault()` no hace nada): puntos `start, validated, folio, sale, payment, stock, cash, journal, precommit, postcommit`.

| Prueba | Resultado |
|---|---|
| Error inyectado en cada punto (`an_injected_failure_at_any_point_rolls_everything_back_and_the_retry_succeeds`) | Sin venta, pago, consumo, movimiento, folio, journal ni outbox; el reintento con el mismo intento confirma una sola venta |
| Aborto real del proceso (`std::process::abort`, proceso hijo) en cada punto (`a_real_process_abort_at_any_point_leaves_all_or_nothing`) | Antes del commit: nada; después: todo. El reintento completa exactamente una venta |
| Disco lleno (`disk_full_during_the_charge_leaves_nothing_and_can_be_retried`) | `STORAGE_FULL` sin efectos parciales; tras liberar espacio el mismo intento confirma |
| Binario real, `RUNLY_LR_FAULT=precommit:abort` (laboratorio F1/F2) | Sin venta; al reiniciar la UI muestra "Cobro interrumpido" y exige resolver |
| Binario real, `RUNLY_LR_FAULT=postcommit:abort` (F3) | Venta conservada, intento CONFIRMED, nada pendiente; reintento = repetición |

## 10. Idempotencia

- `attemptId` (UUID) generado una vez por la UI por intento de cobro y persistido (`charge_attempt`). Mismo intento y mismo contenido: devuelve la misma venta (`replayed: true`). Mismo intento con otro contenido: `ATTEMPT_CONFLICT` (conflicto grave, se pide supervisor).
- Un carrito ya cobrado: `chargeBegin` devuelve `ALREADY_CHARGED` con el `saleId`. Un carrito con intento vivo: el nuevo `chargeBegin` adopta el intento existente.
- UI: doble Enter y doble clic no generan una segunda petición (bandera `busy`); si la respuesta del IPC se pierde, la UI consulta `chargeStatus` del mismo intento antes de cualquier otra cosa.
- Probado: C2 (doble Enter), I1 (dos confirmaciones concurrentes: una venta, una repetida), I2, `retries_never_create_a_second_sale`.

## 11. Folios

Emitidos dentro de la transacción de venta con la lógica de arrendamiento de ADR-05 (`folio_take`, época de restauración incluida). Un rollback no consume número. Folio agotado: `LEASE_EXHAUSTED`; restauración de copia: `LEASE_FROM_BEFORE_RESTORE`; aviso de folios bajos en el resultado (`folioLow`, `folioRemaining`). No se renumera nada. Probado: jornadas de 1 000 y 10 000 ventas con folios consecutivos sin huecos; `stock_folio_and_catalog_guards_hold_at_charge_time`.

## 12. Consumo de existencias

Las reservas del carrito se convierten en `stock_consumption` (PK venta+artículo, `synced` solo avanza) dentro de la transacción; el cupo disponible resta el consumo local no sincronizado (`soldLocal`). Seis niveles visibles por artículo: asignado, consumo conocido por el servidor, vendido localmente, reservado, disponible y pendiente de conciliar (asignado - conocido). Probado: K1 (cupo de 5 vendido completo; la sexta unidad rechazada; persiste tras reinicio), Rust. **Contrato de consolidación para F02-E (Diseñado):** cada `commerce.sale.commit` lleva `consumption: [{itemId, qty}]`; el servidor lo aplicará con `pos-quota-service.recordConsumption` (existe desde F02-B, sin llamador) idempotente por `opId`, y el dispositivo marcará `synced` al recibir el acuse.

## 13. Snapshots de comprobantes, journal y outbox

- Comprobante `runly.receipt-snapshot/v1`: folio, empresa, sucursal, terminal, cajero (id y nombre del grant), fecha, moneda, líneas con snapshot del artículo (SKU, nombre, precio, versión de precio, impuesto), totales, pagos, autorizaciones y el aviso "Comprobante de venta. No es un CFDI.". Sellado; `receipt_hash` e `integrity.payloadHash` verificados al leer (`receiptIntact`). Inmutable.
- Journal: `commerce.sale.commit` (envoltura v2: `contractVersion 2`, `kind SALE`, ids, `seq`, autorización, folio, `seriesGeneration`, tiempos, `dependsOn: [sesión]`, líneas, totales, pagos, consumo, `receiptHash`, `integrity`), `commerce.session.open`, `commerce.cash.movement`, `commerce.session.close`. Cadena de MAC verificada por `storage_verify`.
- Outbox: las operaciones `commerce.*` quedan en PENDING y `claim_batch` las excluye del `/sync/push` genérico (Y1: 71 operaciones comerciales, 0 comprobantes y 0 sesiones de la terminal en el servidor tras reconectar).

## 14. Recuperación

- Cobro interrumpido: un intento STARTED que no pertenece a la ejecución actual se marca `interrupted`. La UI lo muestra con dos salidas: "Registrar cobro" (reabre el panel con el mismo intento; nunca se cobra solo) y "No se cobro" (motivo obligatorio, crea incidencia `CHARGE_INTERRUPTED_ABANDONED`). El arqueo se bloquea mientras haya intentos sin resolver (`UNRESOLVED_CHARGE`).
- Reinicio: sesión, ventas, movimientos y consumo se recuperan (R1).
- Exportación supervisada: `identity_recover_export` incluye ahora `unpaidDrafts` (carritos preparados sin cobrar). **Riesgo residual:** tras una revocación se borran grant y credenciales (diseño de F01-C), por lo que la exportación supervisada local ya no es posible; los datos quedan en disco y su integridad se puede verificar, pero recuperarlos exige la herramienta de conciliación de F02-E (Pendiente).
- Expiración con caja abierta: solo `count`, `resume`, `close` y `chargeAbandon`, solo para quien tiene la capacidad y con la firma del grant válida (E1).

## 15. Protección financiera y seguridad

Sellado AES-GCM con AAD por entidad: comprobante, pago, sesión, movimiento, incidencia. En claro quedan ids, estados, folio (texto), fechas, cantidades consumidas por artículo e importes de movimientos agregables (necesarios para índices y resúmenes): decisión documentada. G1: ni `tendered`, ni el aviso del comprobante, ni `openingAmount`, ni el nombre del cajero aparecen en `store.db` ni en su WAL. Datos financieros nunca pasan por `/sync/push`. Claves de confianza: solo revisión; sin decisiones de custodia; la clave de recuperación no se guarda junto a la operativa; retiro de claves sigue sin cablear (heredado de F02-B).

## 16. Interfaces y atajos

`apps/local-runtime/ui/till.js` (nuevo) y cambios en `pos.js`/`index.html`:

- Bloqueo de terminal: lista de operadores enrolados y PIN; F3 cambia de operador (bloquea).
- Barra de caja: estado (abierta, en arqueo, cerrada), fondo, número de ventas, esperado (si la política lo permite); alertas de cobro interrumpido y de conciliación.
- Cobro: total grande, campo de efectivo, botones de importe exacto y billetes, vista previa de cambio en centavos enteros, Enter confirma, Esc cancela; un escaneo dentro del campo de efectivo (ráfaga de 4 o más teclas a menos de 35 ms) se ignora (C5). Resultado con folio, total, recibido, cambio y estado de sincronización ("pendiente de sincronizar").
- Administración: apertura, movimientos (entrada/retiro con supervisor), arqueo y corte con motivo/supervisor, ventas por folio y comprobante, incidencias.
- Atajos (sin F2/F4/F8 de F02-B): F9 cobrar (o preparar), F6 movimiento, F7 arqueo/corte, F10 ventas, F3 cambiar operador; Enter/Esc en el panel de cobro.
- Sin diálogos nativos; textos en español.

Evidencia visual (capturas del laboratorio, claro y oscuro, no versionadas; se regeneran con `LAB_SHOTS=<dir> node apps/local-runtime/scripts/till-lab.mjs`): bloqueo, panel de cobro, venta confirmada, cobro interrumpido, arqueo y caja cerrada. La revisión de las capturas encontró y corrigió dos defectos: botones primarios ilegibles en tema oscuro y el panel de cobro vacío visible (`display:flex` anulaba `hidden`).

Panel central de terminales (Identidad > Dispositivos, F02-B): ver sección 18.

## 17. Mediciones

### 17.1 Motor (release, `cargo test --release -- --ignored simulated_day`)

| Jornada | p50 confirmación | p95 | máximo | Tamaño por venta |
|---|---|---|---|---|
| 1 000 ventas | 2.18 ms | no registrado | no registrado | ~9 KiB (db+wal tras checkpoint) |
| 10 000 ventas | 7.09 ms | 14.4 ms | 68 ms | ~9 KiB |

La primera versión ocupaba ~14 KiB por venta y crecía en latencia con el volumen; se corrigió con un índice cubriente de consumo y tablas rowid para las filas con blobs.

### 17.2 Binario release sin conexión (laboratorio integrado, paso P1)

Binario release (`target-pos-lab`), WebView2, teclado real, sin conexión, 30 ventas por la UI y 30 por IPC. Equipo de desarrollo Windows 11; números orientativos, no un banco de hardware de tienda.

| Medida | 1 000 productos | 10 000 productos |
|---|---|---|
| Arranque en frío (release) | 630 ms | 1 832 ms (primer arranque con identificador nuevo: incluye crear el perfil de WebView2) |
| Inicio de sesión por PIN (IPC) | | 43 ms |
| F8 hasta "Venta confirmada" en pantalla: p50 / p95 / máx | 76 / 88 ms | 74 / 85 / 86 ms |
| Confirmación por IPC: p50 / p95 / máx | 6.3 / 7.2 ms | 7.1 / 7.9 / 8.2 ms |
| Ventas (50) | | 5.9 ms |
| Historial del journal (100) | | 11 ms |
| Arqueo | | 6.3 ms |
| Memoria del proceso del runtime | 34 MB | 34 MB |
| Crecimiento de `store.db`+WAL por venta (sin checkpoint) | | 12.9 KiB (9 KiB tras checkpoint en el banco de motor) |

Debug sobre el mismo flujo: arranque en frío 520-780 ms. Apertura y cierre de caja no se cronometraron por separado (son operaciones únicas por jornada; se ejercitan en el laboratorio y en el motor, sin medida de latencia). 100 000 productos: no se repitió en F02-C (F01-E midió el catálogo a ese volumen; el cobro no depende del tamaño del catálogo, como muestran 1 000 frente a 10 000).

### 17.3 Laboratorio HTTPS release: no realizado

El binario release exige HTTPS (correcto). Preparar un laboratorio HTTPS con certificados confiables "solo en su contexto" exigiría que el binario release acepte una raíz de confianza adicional por configuración, lo que equivale a relajar TLS en el artefacto que se distribuye. No se hizo. En su lugar, el aprovisionamiento y la sincronización se hicieron con la compilación debug sobre loopback HTTP (solo debug lo permite) y el binario release se midió **sin conexión** sobre una copia de esos datos bajo su propio identificador de laboratorio (`mx.runly.local-runtime.f02c-lab`, compilado con `TAURI_CONFIG`), que se elimina al terminar; el directorio de datos existente de otra compilación (`mx.runly.local-runtime.prototype`) no se tocó. Quedan sin medir en release: aprovisionamiento, sincronización y renovación por HTTPS. Propuesta: un laboratorio con un servidor HTTPS cuyo certificado firme una CA de prueba instalada en el almacén de certificados del usuario de una VM desechable (nunca en el equipo de desarrollo), F02-D o F07.

## 18. Panel central de administración de terminales

Probado en navegador por primera vez (dictamen de F02-B "sin prueba en navegador" queda cerrado): `.e2e/pos-terminal-admin-ui.mjs` levanta una pila desechable (Supabase en Docker, todas las migraciones, API y web del árbol de trabajo en puertos propios), crea sucursal, terminal y producto con existencias por la API real y recorre Identidad > Dispositivos con Playwright. 16/16: estados vacíos; crear serie de dispositivo desde el formulario (código en mayúsculas, emisor, estado, sin rangos); segunda serie en la misma terminal rechazada con error visible; asignar cupo de 5 (fila y servidor coinciden); asignar 9 con solo 3 libres rechazado con error visible; devolver cupo pide confirmación que advierte de la doble venta; el saldo de la sucursal no se mueve; contraste WCAG AA sin fallos en claro y oscuro; sin desbordamiento horizontal en 1 440 px ni en teléfono; un rol de solo lectura ve series y cupos sin controles de escritura; sin errores de consola ni respuestas 5xx. El script vive en `.e2e/` (ignorado por git, como los demás E2E locales); usa su propio inicio de sesión porque el ayudante compartido aún busca el texto de botón anterior ("Acceder al sistema"; hoy "Iniciar sesión"). Pendiente heredado: el formulario de cupos sigue pidiendo el UUID del producto (sin selector).

## 19. Pruebas y regresiones

### 19.1 Runtime Rust

Ambas variantes de compilación, sin detenerse en la primera falla: carrito 9, folios 12, runtime 5, almacén 10, caja/cobro 14, confianza 1, vectores 3 (más 4 pruebas de volumen ignoradas), todas OK con `APP_ID` por defecto y con `RUNLY_LR_APP_ID=runly.pos`. La variante POS fallaba en `f01c_pending_queue_moves_into_the_journal_without_loss` (F01-C) porque la prueba sellaba su archivo con el propósito fijo `runly.prototype` mientras el runtime usa el `APP_ID` de la compilación; era un defecto del fixture, no del producto: se corrigió el fixture para usar `APP_ID` (`161cb3b21`).

Pruebas nuevas en `tests/till.rs` (14 + 1 ignorada de volumen): venta atómica con cambio exacto; validación de efectivo y rechazo de otras formas de pago; reintentos sin segunda venta; fallo inyectado en cada punto; aborto real del proceso en cada punto; intento interrumpido con motivo e incidencia; disco lleno; guardas de existencias, folios y catálogo al cobrar; carrito o hash manipulado; reglas de sesión, movimientos, arqueo y cierre; reinicio y revocación conservan sesión y ventas; base v4 con carritos que migra a v5 en sitio; jornada simulada de 100 (y 1 000/10 000 ignorada).

### 19.2 Laboratorio integrado (`apps/local-runtime/scripts/till-lab.mjs`)

Binario POS real (debug y release), WebView2 por DevTools con eventos de teclado reales, routers reales sobre PostgreSQL desechable, datos sintéticos, sin 4010/5173. 30 comprobaciones, todas OK:

S0 preparación; A1 autoridad única (409); N1 aprovisionamiento y descarga (catálogo, cupo, folios); U1 arranque sin conexión y PIN (incorrecto rechazado); T1 sin caja no se cobra; T2 apertura desde la UI; T3 apertura duplicada; C1 efectivo insuficiente; C2 doble Enter = una venta, cambio exacto; C3 comprobante íntegro = Decimal del servidor; C4 envoltura v2 válida en el journal; C5 ráfaga de escáner ignorada; C6 importe exacto; I1 confirmaciones concurrentes y conflicto; I2 carrito ya cobrado; I3 tarjeta/transferencia/dividido rechazados; F1 aborto antes del commit; F2 resolución "Registrar cobro"; F3 aborto después del commit; M1 movimientos y supervisor; M2 F3 y operador sin permisos de caja; K1 cupo agotado por ventas; R1 reinicio; P1 release; X1 arqueo y corte con faltante; X2 cierre repetido y venta tras cierre; Y1 reconexión sin envío comercial; E1 expiración (+40 días simulados); V1 revocación; G1 datos en reposo.

Regresión F02-B (`pos-lab.mjs`, 56 comprobaciones): OK (su paso F2 ahora espera "Abre la caja": preparar ya abre el cobro, que exige caja abierta).

Defecto real encontrado por el laboratorio y corregido: una pasada incremental de catálogo sin productos cambiados trae `currency: null` y sobrescribía la moneda conocida; después de reconectar no se podía abrir caja (`CURRENCY_UNKNOWN`). Ahora se conserva la conocida (`COALESCE`), con aserción en `tests/cart.rs`.

### 19.3 Mapa de las 60 pruebas funcionales obligatorias

| # | Prueba | Evidencia |
|---|---|---|
| 1-4 | Aprovisionamiento, catálogo, cupos, folios | N1 |
| 5-6 | Arranque offline, autenticación local | U1 |
| 7-9 | Apertura, duplicada, fondo inicial | T2, T3 |
| 10-11 | Carrito, escaneo | C1/C2 (UI), pos-lab S2-S4 |
| 12-13 | Descuentos autorizados y rechazados | pos-lab D1-D8 (F02-B, sin cambios) |
| 14 | Preparación de cobro | C1 (F8 abre el cobro), pos-lab F2/F3 |
| 15-18 | Exacto, superior, cambio, insuficiente | C6, C2, C1 |
| 19 | Pago inválido | I3, Rust `cash_input_is_validated_and_other_methods_are_refused` |
| 20-27 | Confirmación, folio, pago, consumo, efectivo, comprobante, journal, outbox | C2-C4, K1, Rust `cash_sale_is_one_atomic_record_with_exact_change` |
| 28-29 | Doble clic, doble Enter | C2 (doble Enter); doble clic usa la misma bandera `busy` (Sin prueba integrada separada) |
| 30-31 | Reintento, pérdida de respuesta del IPC | I1, F3 (`chargeStatus` tras perder la respuesta), Rust |
| 32-33 | Cierre abrupto antes y después del commit | F1-F3, Rust (aborto real en 10 puntos) |
| 34-35 | Disco lleno, fallo de transacción | Rust |
| 36-38 | Reinicio, recuperación, historial | R1, F2, C3 |
| 39-40 | Última unidad, cupo agotado | K1, Rust |
| 41 | Rango de folios agotado | Rust `stock_folio_and_catalog_guards_hold_at_charge_time` |
| 42-43 | Carrito y snapshot manipulados | Rust `tampering_with_the_prepared_cart_or_the_hash_is_refused` |
| 44 | Cambio de catálogo | Rust (revisión obligatoria al cobrar), pos-lab C1-C6 |
| 45 | Cambio de operador | M2 (F3) |
| 46-48 | Entrada, retiro, supervisor | M1 |
| 49-51 | Arqueo exacto, sobrante, faltante | E1 (exacto), X1 (faltante), Rust (sobrante) |
| 52-53 | Cierre, cierre repetido | X1, X2 |
| 54 | Venta sin caja | T1, X2 |
| 55-56 | Expiración, revocación | E1, V1, Rust |
| 57 | Recuperación supervisada | Rust (`unpaidDrafts` en la exportación); tras revocación no es posible (sección 14) |
| 58 | Aislamiento empresarial | Rust (consultas por empresa y terminal); sin prueba integrada con dos empresas |
| 59 | Conservación de pendientes | Y1, V1 |
| 60 | Rechazo de pagos electrónicos | I3 |

Devoluciones: no implementadas (sección 20), sin pruebas.

### 19.4 Suites de regresión

| Suite | Resultado |
|---|---|
| Commerce canónica (`scripts/test-commerce-current-schema.mjs`) | 231: 230 pasan, 0 fallan, 1 omitida |
| PostgreSQL real POS (`scripts/test-pos-commercial-postgres.mjs`, series y cupos) | 13/13 |
| Local Identity (contratos, dinero, envoltura v2) | 29/29 |
| Offline (`packages/offline`) | 139/139 |
| SDK | 103/103 |
| API POS (`routes/pos/__tests__`, incluye la autoridad única) | 81/81 |
| API dispositivos offline (`services/__tests__/offline-*`) | 5/5 |
| Runtime Rust (dos variantes) | ver 19.1 |
| Carritos y regresión F02-B (`pos-lab.mjs`) | OK |
| Build web | compila |
| Migraciones locales | v1-v5 en cada prueba Rust; v4 con carritos -> v5 en sitio |
| Migraciones centrales | F02-C no añade; las existentes se aplican completas en la pila desechable del panel |
| Fallas heredadas | `api-entrypoint` sigue fallando en Windows (la prueba ejecuta la ruta de contenedor `/app/...`, que Git Bash traduce a `C:Program FilesGitapp`): no afecta al runtime POS. `notes-storage-gate` sigue fallando: `setup-external.mjs` ejecuta `prisma migrate deploy` antes de la compuerta de Notes Storage; **sí afecta a la distribución futura del instalador externo**; fuera del alcance de F02-C, sin corregir |
| No ejecutadas | Desktop completo, Calendario, Asistencia: F02-C no toca esos paquetes |

## 20. Cancelaciones y devoluciones

- Cancelar antes de cobrar: libera reservas (F02-B). Cancelar un carrito PAID: `CART_PAID` (trigger `cart_paid_final`).
- Cancelar un cobro en curso (Esc): `chargeAbandon`, sin motivo si el intento es de esta ejecución; con motivo e incidencia si quedó interrumpido.
- Devoluciones y anulaciones de ventas confirmadas: **deshabilitadas**. Una devolución segura sin conexión necesita la venta original consolidada o una política de devolución local con límite, supervisor, documento `REFUND` con `dependsOn` y reverso de consumo; la envoltura v2 ya admite `REFUND` (exige `dependsOn`) y existe el movimiento `REFUND_OUT`, pero no hay flujo (Diseñado).

## 21. Riesgos residuales y bloqueos

Riesgos:

1. Ventas solo locales: hasta F02-E, las ventas, pagos, consumo y cortes viven solo en el dispositivo (con respaldo local). La pérdida física del equipo antes de F02-E pierde esas ventas para el servidor.
2. Tras una revocación no hay exportación supervisada local (sección 14).
3. Sin laboratorio HTTPS release (sección 17.3).
4. Política de cierre ciego y límite de diferencia (50.00) no configurables desde el servidor (constantes/campo del grant sin UI).
5. Escáner físico, cajón de dinero e impresora sin probar; los efectos `print`/`drawer` devuelven `NOT_CONFIGURED`.
6. Aislamiento empresarial probado solo en Rust.
7. Migración local v5 reconstruye la tabla `cart` (procedimiento oficial de SQLite con `foreign_key_check`); probada desde v4 con carritos, no desde instalaciones de usuarios (no existen).
8. Retiro de claves de confianza sin cablear (heredado).
9. Migraciones F01-C, F02-A y F02-B sin aplicar en entornos del usuario (heredado; F02-C no añade migraciones de servidor).

Bloqueos: ninguno dentro del alcance. Fuera de alcance: producción (no habilitada), pagos electrónicos, sincronización comercial (F02-E), Android.

## 22. Migraciones y archivos modificados

Migraciones: **local** v5 `005_till.sql` (carrito con estado PAID reconstruido; `till_session`, `cash_movement`, `sale`, `sale_payment`, `stock_consumption`, `charge_attempt`, `till_incident`); `migrate()` ahora ejecuta cada migración con `foreign_keys=OFF` fuera de la transacción y `foreign_key_check` antes del commit. **Servidor:** ninguna.

Archivos (desde `6c9db4d6a`, solo los de la fase):

- Runtime: `src/store/{sale.rs, till.rs, sql/005_till.sql}` (nuevos); `src/store/{journal.rs, folio.rs, migrations.rs, mod.rs, cart.rs, sync.rs, projection.rs}`; `src/{money.rs, pos.rs, runtime.rs, commands.rs, lib.rs}`; `build.rs`; `permissions/local-identity.toml`, `permissions/autogenerated/pos_till.toml`.
- Pruebas: `tests/till.rs` (nuevo), `tests/store.rs`, `tests/cart.rs`; `scripts/till-lab.mjs` (nuevo), `scripts/pos-lab.mjs`.
- UI: `ui/till.js` (nuevo), `ui/pos.js`, `ui/index.html`.
- Servidor: `routes/pos/pos-session-service.js`, `routes/pos/pos-recovery-sessions.js`, `routes/pos/__tests__/pos-session-service.test.js`, `services/offline-device-service.js`, `scripts/offline-real-backend.mjs`.
- Paquetes: `packages/local-identity/src/apps.js`.
- Documentos: este informe y el anexo 28 del plan maestro.

## 23. Propuesta detallada de F02-D: comprobantes y efectos posteriores al commit

Objetivo: que una venta confirmada localmente produzca un comprobante entregable al cliente sin poner en riesgo la venta, con los efectos físicos como estados independientes.

1. **Cola de efectos posteriores al commit** (Rust): tabla `sale_effect(sale_id, kind PRINT|DRAWER|DISPLAY, state PENDING|DONE|FAILED|SKIPPED, attempts, last_error)` creada en la misma transacción de la venta (sin ejecutarse en ella). Un fallo de impresión o de cajón nunca revierte ni duplica la venta; reintento manual o automático con límite.
2. **Representación del comprobante**: plantilla mínima a partir de `runly.receipt-snapshot/v1` (sin Ticket Designer completo): encabezado de empresa y sucursal desde el grant, líneas, impuestos, pagos, cambio, folio, cajero y la leyenda "No es un CFDI". Salida en texto de 32/42/48 columnas y en HTML para vista previa.
3. **Reimpresión**: siempre desde el snapshot inmutable, marcada "COPIA", con auditoría (quién, cuándo); nunca desde el catálogo vigente.
4. **Impresión**: adaptador Windows (cola de impresión del sistema) y ESC/POS por USB/serie en el runtime, detrás de una interfaz `Printer` pequeña; sin declarar compatibilidad con modelos no probados. Coordinar con F04a (Device Hub) para no duplicar controladores.
5. **Cajón**: apertura solo tras una venta en efectivo confirmada o un movimiento autorizado (pulso ESC/POS por la impresora), registrada como efecto; apertura sin venta exige supervisor e incidencia.
6. **Pantalla del cliente**: contrato de eventos (`cart.updated`, `sale.confirmed`) sin implementar hardware.
7. **Consulta de comprobantes**: búsqueda por folio, fecha y operador con vista del comprobante (ya existe la base en `sales`/`sale`), envío por correo diferido hasta tener conexión (cola), sin datos de pago sensibles.
8. **Configuración desde el servidor**: política de cierre (visible/ciego), límite de diferencia, encabezado del comprobante y ancho de papel en el grant (`posPolicy`), con UI en la administración de terminales.
9. **Pruebas**: impresora simulada que falla, se desconecta o tarda; venta confirmada intacta; reimpresión idéntica byte a byte salvo la marca de copia; laboratorio con impresora real solo si hay hardware disponible.
10. **Fuera de F02-D**: devoluciones y anulaciones (necesitan F02-E o una política local acordada), sincronización comercial (F02-E), CFDI.

Condiciones para iniciar F02-D: decidir si las devoluciones offline entran antes o después de F02-E; disponer de al menos una impresora térmica para la prueba física; mantener el binario en modo laboratorio hasta F02-E.
