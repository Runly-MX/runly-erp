# Runly POS F02-E: sincronización comercial, conciliación y recuperación de terminales revocadas

Fecha: 2026-12-06. SHA inicial: `981e834e0` (cierre de F02-D). SHA final: el commit que contiene este informe (`git log -1 -- docs/RUNLY_POS_F02E_COMMERCIAL_SYNCHRONIZATION.md`). Commits propios: `f3cead9a7` (importación central), `99bbff2d2` (motor nativo), `4dac80dbc` (panel de la caja), `f38e7c963` (centro de conciliación en el ERP), `66e5c3632` (laboratorio integrado y ACL), `9fde285ef` (bloqueo de número de orden, registro de errores, banco y simulación), `1550f2069` (`summary.revoked` y fixture de `till-lab`) y el de este informe. Entre ellos hay un commit ajeno de Home (`8778ee9a5`) que no forma parte de la fase.

Sin push, sin despliegue, sin publicar paquetes, imágenes ni instaladores, sin tocar bases reales ni VPS, sin aplicar migraciones fuera de bases desechables propias. Todas las ventas, terminales y empresas de esta fase son **datos sintéticos de laboratorio**. El cobro offline **no** está habilitado en producción. Las devoluciones siguen bloqueadas. No se generaron, desplegaron ni rotaron claves reales.

Leyenda: **Probado** (implementado y probado sobre PostgreSQL real, SQLite real y/o el binario Windows real), **Diseñado** (contrato escrito, sin implementación), **Pendiente**, **Bloqueado** (no realizable dentro del alcance autorizado).

## 1. Dictámenes

| Área | Dictamen | Fundamento |
|---|---|---|
| Recepción duradera (PostgreSQL) | APTO | `pos_commerce_inbox` con única `(empresa, opId, hash)`; aplicar y registrar el resultado ocurren en la misma transacción (sección 3) |
| Idempotencia permanente | APTO | Estados finales devueltos sin cambio en cada reenvío; una operación de hace 41 días repite su respuesta (banco M3, PG) |
| Importación de ventas | APTO | Venta, líneas, pago, comprobante y consumo en una transacción por operación; IDs del dispositivo conservados; fecha original separada de la importación (laboratorio L17) |
| Pagos | APTO | Un pago en efectivo por venta; suma central = suma local (L18) |
| Movimientos de efectivo | APTO | Solo movimientos manuales, una vez por `opId` (`source_op_id` única) (L19) |
| Existencias | APTO | Un movimiento de libro mayor por línea controlada, clave determinista; cupo consumido una vez; ventas en línea concurrentes no se cruzan (L20, banco) |
| Folios | APTO | Exactamente los emitidos por el dispositivo, sin renumerar; folio repetido va a conciliación (L21, PG) |
| Comprobantes | APTO | Snapshot del dispositivo verificado por hash y guardado junto al documento central (L23) |
| Cortes | APTO | El cierre espera a sus ventas (`SALES_PENDING`); importes que no cuadran van a conciliación (`CLOSE_MISMATCH`) (L22, PG) |
| Orden y dependencias | APTO | Fuera de orden queda `WAITING_DEPENDENCY` y se drena al llegar el padre (PG) |
| Confirmaciones firmadas | APTO | Acuse Ed25519 ligado a instancia, dispositivo, operación, entidad, hash y estado; el dispositivo lo verifica con la confianza fijada (Rust) |
| Motor de sincronización nativo | APTO CON CONDICIONES | Lotes, retroceso con jitter, tiempo límite, reanudación tras reinicio, pausa ante 401/403; respuesta perdida tras el commit probada en el binario real (L12-L15). Una terminal a la vez en el laboratorio (sección 15) |
| Experiencia del cajero | APTO | Panel con contadores, última confirmación, "Sincronizar ahora" y recuperación (capturas claro/oscuro) |
| Centro de conciliación (ERP) | APTO CON CONDICIONES | Lista, detalle, historial de decisiones y acciones con motivo obligatorio; sin "forzar importación" ni edición de importes; validado en navegador con datos sintéticos interceptados (la base de desarrollo compartida no tiene la migración, sección 12) |
| Recuperación de terminales revocadas (P0) | APTO | Autorización firmada de un solo uso, paquete cifrado y firmado por el dispositivo, entrega por red o archivo, mismas reglas de importación, reenvío idéntico sin efectos (L24-L28, PG) |
| Claves comprometidas | APTO CON CONDICIONES | Revocación `COMPROMISED` manda todo a revisión reforzada (PG); sin rotación real de claves (no autorizada) |
| Detección de clonación | APTO | Misma secuencia con otro `opId` = `CLONE_SUSPECTED` grave (PG) |
| Migración local v5/v6 a v7 | APTO | Probada sobre almacenes con datos (Rust) |
| Spooler colgado | APTO | Tiempo límite (45 s) y estado `UNKNOWN`, sin reintento automático (Rust) |
| Nota de reimpresión | APTO | Sellada en reposo (AES-GCM) (Rust) |
| Ampliación de capacidades | APTO | Nunca automática; solo un administrador y solo capacidades declaradas por la aplicación (PG) |
| Integración ERP | APTO | Historial de órdenes muestra "registrada sin conexión, importada ..." con ambas fechas |
| Rendimiento | APTO CON CONDICIONES | 23-28 operaciones/s por terminal; la venta en línea no se degrada durante la importación (p50 131 ms durante, 136 ms antes, con 10 000 ventas); 10 000 ventas tardan ~6 min; la venta offline en release es más lenta que en F02-D sin causa identificada (sección 15) |
| Simulación de 30 días | APTO CON CONDICIONES | Simulación temporal, no 30 días naturales; sin certificación de uso prolongado (sección 11) |
| Aislamiento entre empresas | APTO | Laboratorio I1 con filas reales en la misma base + PG |
| Windows | APTO CON CONDICIONES | Binario debug real; sin laboratorio HTTPS release (sección 13) |
| Android | NO APTO | Sin cambios |
| Producción | NO HABILITADO | El cobro offline sigue deshabilitado fuera del laboratorio |
| Devoluciones offline | BLOQUEADO (por diseño) | Solo diseño F02-E2 (sección 16) |
| Inicio de F02-F | APTO CON CONDICIONES | Condiciones en la sección 18 |

## 2. Matriz implementado / verificado / diseñado / pendiente

| Elemento | Implementado | Verificado | Diseñado | Pendiente |
|---|---|---|---|---|
| Rutas `POST /offline-devices/sync/commerce` y `/sync/commerce-recovery` (prueba de posesión, 16 MB, 200 por lote) | Sí | PG + laboratorio | | |
| Bandeja duradera, resoluciones y recuperaciones (migración `20270131000000_pos_commerce_sync`) | Sí | PG (sobre datos existentes, deriva 0) | | |
| Importación de apertura, venta, movimiento y cierre | Sí | PG + laboratorio | | |
| `commerce.folio.issue` (auditoría de folio emitido) | No: queda local | | Sí (telemetría) | Importación opcional |
| Acuses firmados y su verificación en el dispositivo | Sí | Rust + laboratorio | | |
| Motor nativo (lotes, retroceso, pausa, reanudación) | Sí | Rust + laboratorio | | Concurrencia de dos terminales reales simultáneas |
| Panel del cajero y recuperación en la caja | Sí | Laboratorio (capturas) | | |
| Centro de conciliación, recuperación y tipo de revocación en el ERP | Sí | Navegador (datos interceptados) + rutas reales en el laboratorio | | Prueba de navegador contra la base de desarrollo migrada |
| Tipo de revocación (ADMINISTRATIVE / LOST / COMPROMISED, solo escala) | Sí | PG + laboratorio | | |
| Clonación | Sí | PG | | Restauración de respaldo real seguida de sincronización en el binario |
| Claves comprometidas | Sí | PG | Rotación real | Rotación (no autorizada) |
| Migración local v7 | Sí | Rust | | |
| Tiempo límite del spooler y nota sellada | Sí | Rust | | Impresora física |
| Ampliación de capacidades | Sí | PG | | UI de ampliación en el ERP |
| Origen offline en el historial de órdenes | Sí | Build + navegador | | |
| Banco de volumen y simulación de 30 días | Sí | Sección 10-11 | | |
| Laboratorio HTTPS release | | | | Bloqueado (sección 13) |
| Devoluciones (F02-E2) | | | Sí | Implementación |
| Edge | | | Notas | Implementación (fuera de alcance) |

## 3. Recepción, idempotencia y estados

- Cada operación se procesa en su propia transacción con un bloqueo `commerce-op:<empresa>:<opId>`. Si la aplicación falla con un resultado controlado (conflicto, conciliación), la transacción se revierte y una segunda transacción registra la fila con su estado: nunca queda un efecto parcial. P2002/P2034 se reintentan hasta 3 veces.
- `payload_hash` = SHA-256 del JSON canónico de la operación completa (igual en JS y en Rust, probado).
- Estados: `RECEIVED`, `WAITING_DEPENDENCY`, `APPLIED`, `DUPLICATE`, `RECONCILE`, `RESOLVED`, `REJECTED_INTEGRITY`, `REJECTED_AUTH`. Los finales se devuelven sin cambio en cada reenvío; la identidad es permanente (no hay ventana de 30 días).
- Misma identidad con contenido distinto: `RECONCILE` `IDENTITY_CONFLICT` grave, nunca sobrescritura. Misma secuencia del mismo dispositivo con otro `opId`: `CLONE_SUSPECTED` grave.
- Un rechazo por dispositivo revocado en la ruta ordinaria (`DEVICE_REVOKED`, 410) **no** se persiste: esas operaciones siguen recuperables por el camino supervisado.
- Mapeo en el dispositivo: `APPLIED`/`DUPLICATE` -> ACKNOWLEDGED; `WAITING_DEPENDENCY` -> RETRYABLE (30 s); `RECONCILE` -> RECONCILIATION_REQUIRED (consulta cada 10 min); `RESOLVED`/`REJECTED_*` -> CONFLICT con su fila de conflicto; sin acuse o acuse inválido -> RETRYABLE (`NO_ANSWER` / `ACK_INVALID`) con retroceso exponencial (1 s a 5 min, +25 % de jitter).

## 4. Ventas, pagos, existencias, folios, comprobantes y cortes

- La orden central reutiliza el `saleId` del dispositivo (`PosOrder.id`), con `source = OFFLINE_DEVICE`, `deviceId` e `importedAt`; la hora original queda en `openedAt`/`paidAt`. Precios, impuestos y descuentos son los del snapshot: nunca se recalculan con el catálogo vigente (banco M2: precio central cambiado a 175.00, ninguna línea importada lo toma).
- El número de orden comparte el bloqueo `order-number:<empresa>` con la creación de órdenes en línea (ver hallazgo 2 en la sección 9).
- Existencias: por cada artículo controlado se toma el cupo ACTIVO con bloqueo, se registra un evento `CONSUMED` con identificador determinista y un movimiento de libro mayor `sale:<orden>:<línea>` (`POS_SALE`). Los artículos no controlados no generan movimiento. Un excedente sobre el cupo (`QUOTA_EXCEEDED`) solo se importa tras revisión y sale de las existencias libres de la sucursal; cupo cerrado o inexistente va a conciliación.
- Folios: el comprobante central lleva el folio del dispositivo; un folio ya usado por otra venta es `FOLIO_CONFLICT` (no se renumera). El número interno del comprobante central se asigna bajo `receipt:<empresa>`.
- Comprobante central: `{ source: OFFLINE_DEVICE, deviceId, envelopeHash, deviceReceipt, document }`.
- Cortes: el cierre espera (`SALES_PENDING`) hasta que las ventas y movimientos importados alcanzan el resumen; si no cuadran, `CLOSE_MISMATCH`. Una apertura que se superpone a otra caja abierta de la terminal es `SESSION_OVERLAP` (índice único parcial `pos_session_one_open_terminal`).

## 5. Revocación, recuperación, claves comprometidas y clonación

- Tipo de revocación (solo escala): ADMINISTRATIVE (lo anterior a la revocación se importa normalmente; lo posterior es `AFTER_REVOCATION`), LOST (`DEVICE_LOST`, grave) y COMPROMISED (`KEY_COMPROMISED`, grave). Operaciones con hora más de 10 min en el futuro: `FUTURE_TIME`. Todos estos motivos son revisables: aceptarlos exige una persona y un motivo.
- Recuperación supervisada: el administrador autoriza (motivo obligatorio) y recibe un token firmado por la instancia (`runly.commerce-recovery/v1`, 72 h, una clave X25519 propia). La caja verifica el token contra su confianza fijada, arma un paquete X25519 + HKDF-SHA256 + AES-256-GCM con sus operaciones pendientes y lo firma con la clave del dispositivo. Entrega por red (la prueba de posesión se admite aunque esté revocado) o como archivo que se sube en el ERP. Una autorización admite un solo paquete; el mismo paquete repite las mismas respuestas; otro paquete es `RECOVERY_USED`.
- Laboratorio (binario real): revocación administrativa mientras la caja estaba sin conexión, una venta posterior, 410 al reconectar, recuperación pegando el token en la caja, 5 operaciones consolidadas y la venta posterior en conciliación; un reintento la deja ahí; aceptarla tras revisión la importa una vez y deja dos decisiones en el historial (L24-L26).

## 6. Motor nativo y experiencia del cajero

- `sync_run` real entrega primero las operaciones comerciales (lotes de 100, hasta 50 lotes, 60 s por petición) y después descarga. 410 aplica la revocación y detiene; 401/403 pausan 15 min.
- Panel "Sincronización con la instancia": por consolidar, esperando, en conciliación, rechazadas, consolidadas, ventas sin consolidar, pendiente más antigua, última confirmación y el motivo del último intento. Sincroniza solo cada 60 s mientras está visible y al volver la red.
- Con la terminal revocada aparece el recuadro de recuperación (pegar autorización; "Enviar por red" o "Guardar paquete para el ERP").

## 7. Centro de conciliación en el ERP

Ubicación: Identidad > Dispositivos offline, sección "Sincronización de terminales offline" (junto a series, cupos y perfil de comprobante).

- Resumen por terminal (estado y tipo de revocación, consolidadas, requieren atención, última recepción y diario), "Ver operaciones" y "Recuperación" para terminales revocadas.
- Lista con filtro "Requieren atención" por omisión; detalle con importe, fechas original y de recepción, partidas, dependencias, huella, otras copias y el historial de decisiones con autor.
- Acciones: Reintentar, Aceptar tras revisión (solo motivos revisables), Rechazar (no en aperturas), Agregar nota; todas con motivo de 3 a 500 caracteres y registro en `pos_commerce_resolution`. No hay forma de editar importes ni de forzar una importación.
- Revocar pide el tipo de revocación y explica su efecto.
- Evidencia: capturas claro, oscuro y móvil en `.e2e/shots/f02e-*` (local, no versionado).

## 8. Seguridad y protección de datos

- Todas las rutas del dispositivo exigen prueba Ed25519 sobre el cuerpo exacto con marca de tiempo; capacidad `pos.sale.create` o `pos.session.open` y terminal asignada.
- La importación verifica integridad (hash de la envoltura, hash del comprobante), alcance (empresa, sucursal, terminal, dispositivo) y política antes de escribir.
- El secreto de recuperación (PKCS8) se guarda en la instancia hasta cancelar la autorización, para responder igual a un reenvío del mismo paquete; la lista de recuperaciones nunca lo devuelve. Riesgo residual en la sección 17.
- El operador del paquete no se coteja contra la lista de usuarios del grant en la instancia (riesgo residual).
- Tablas nuevas con RLS habilitado y sin permisos para `anon`/`authenticated` cuando existen.

## 9. Hallazgos corregidos durante la fase

1. **Comandos nativos sin ACL**: `commerce_status` y `commerce_recovery` estaban registrados en Rust pero no en `build.rs` ni en el permiso `allow-local-identity`; el panel y la recuperación habrían fallado en el binario. Lo detectó el laboratorio integrado; corregido (`66e5c3632`).
2. **Número de orden en carrera con el POS en línea**: la importación bloqueaba `pos-order-number:<empresa>` y la creación en línea `order-number:<empresa>`; con ventas en línea simultáneas había colisiones `(company_id, order_number)` (500 reintentables). Lo detectó el banco; corregido usando la misma clave. Después: 0 reintentos en línea durante las importaciones.
3. **500 desconocidos sin registro** en `pos-v2-routes.js`: ahora se registran en el servidor (`[pos/v2]`), sin cambiar la respuesta.
4. **El router comercial creaba su propio servicio de dispositivos**: ahora acepta uno inyectado (`offlineDevices`), lo que usa el laboratorio; producción no cambia.
5. **`sync_run` perdía `summary.revoked`** cuando la revocación llegaba por la entrega comercial, porque la llamada terminaba antes de marcarlo. Lo detectó `till-lab` V1; restaurado (`1550f2069`).
6. **Laboratorio**: la base desechable se construye desde `schema.prisma` y no tiene objetos solo-SQL. `commerce-lab` y el banco instalan, tal cual, el disparador real `commerce_balance_projection` desde su migración para que las existencias se comporten como en producción. Los demás laboratorios no cambian.

## 10. Rendimiento (medido, banco `scripts/bench-pos-commerce-sync.mjs`)

Una terminal, una empresa por nivel, PostgreSQL 18 desechable en Docker local; mezcla de productos controlados y no controlados, impuestos 16/8/0 %, descuentos, un movimiento cada 50 ventas y una caja por cada 500 ventas; ventas en línea del mismo producto ejecutándose continuamente durante la importación.

| Medición | 100 ventas | 1 000 ventas | 10 000 ventas |
|---|---|---|---|
| Operaciones (ventas + aperturas, movimientos y cierres) | 104 | 1 024 | 10 240 |
| Tiempo total de importación | 4.5 s | 36.1 s | 368 s |
| Operaciones por segundo | 23.1 | 28.3 | 27.8 |
| Ventas consolidadas por minuto | 1 333 | 1 660 | 1 629 |
| Lote de 200: p50 / p95 | un solo lote (4.5 s) | 7.1 s / 7.3 s | 7.1 s / 8.4 s |
| CPU del proceso Node (promedio) | 80 % | 60 % | 58 % |
| Memoria RSS máxima del proceso Node | 186 MB | 254 MB | 487 MB |
| Conexiones PostgreSQL (máximo) | 3 | 3 | 3 |
| Crecimiento del almacenamiento (tablas comerciales) | 1.4 MB (14.5 KB/venta) | 12.2 MB (12.5 KB/venta) | 117.7 MB (12.1 KB/venta) |
| Venta en línea antes de la importación: p50 | 141 ms | 118 ms | 136 ms |
| Venta en línea durante la importación: p50 / p95 | 132 / 229 ms | 130 / 157 ms | 131 / 166 ms |
| Ventas en línea durante la importación (mismo producto) | pocas (importación de 4.5 s) | 272 | 2 717 |
| Reintentos / errores de ventas en línea | 0 / 0 | 0 / 0 | 0 / 0 |
| Reenvío de operaciones ya importadas | sin efectos | 180 op/s, sin efectos | 212 op/s, sin efectos |
| Movimientos de existencias por línea controlada | 75 de 75 | 750 de 750 | 7 500 de 7 500 |

- La memoria del proceso incluye las operaciones que el banco genera en memoria, no solo la importación.

- Las cifras son de esta máquina (Windows, Docker Desktop) y de un proceso Node que contiene la importación; no incluyen el CPU del contenedor PostgreSQL.
- El costo es ~36 ms por operación: una transacción por operación con bloqueos de orden, folio, cupo y existencias. Es deliberado (aislamiento de fallos por operación); agrupar transacciones es una optimización posible, no necesaria para el volumen esperado de una terminal.
- Límites vigentes: 200 operaciones y 16 MB por petición; la terminal envía lotes de 100, hasta 50 por ronda; cada terminal se procesa en secuencia dentro de su petición, por lo que una terminal no puede abrir más de una conexión de importación a la vez; 3 reintentos por conflicto de serialización.
- No se midió el efecto sobre inicio de sesión ni Home: la importación no comparte tablas con ellos; la única tabla compartida con el POS en línea es la de órdenes, medida arriba.

## 11. Simulación de 30 días

Una terminal acumula 30 días sin conexión (30 cajas; 1 625 ventas; 1 705 operaciones) y se reconecta con el reloj de la instancia 41 días después de la primera venta. Resultado: 1 705 de 1 705 operaciones `APPLIED` en 47 s (36.2 op/s) y 30 cajas cerradas con origen `OFFLINE_DEVICE`. Antes de la reconexión el precio central cambió a 175.00, y ninguna línea importada tomó el precio nuevo. Una operación de hace 41 días, reenviada después de la importación, devuelve la misma respuesta `APPLIED`: la identidad no caduca.

Es una **simulación temporal** (hora de las operaciones y reloj de la instancia desplazados), no una prueba de 30 días naturales; no se declara certificación de uso prolongado. Cubre aperturas, ventas, pagos, movimientos, cortes, folios, consumos de cupo, un cambio central de precio y la recepción 41 días después de la primera venta. Reinicios, cambios de operador y expiración del grant están cubiertos en el binario por `till-lab` (E1 con +40 días) y por las pruebas Rust, no en esta simulación. El grant no se extendió para facilitar la prueba.

## 12. Migraciones y base de desarrollo

- Servidor: `20270131000000_pos_commerce_sync` (aditiva). Probada tal cual sobre una base con datos de la versión anterior (órdenes sin cambio, todas `ONLINE`), deriva 0 frente a `schema.prisma`.
- Local: v7 `007_commerce_sync.sql` (`commerce_ack`, `commerce_recovery`, nota sellada en `print_job`). Probadas v5 -> v7 y v6 -> v7 con datos.
- **La base de desarrollo compartida no tiene la migración** y no se aplicó (regla de la fase). Mientras no se aplique, con la API de desarrollo actual `GET /offline-devices`, `/pos/commercial/series`, `/quotas`, `/receipt-profile` y `/pos/commercial/sync/*` responden 500 en esa base (el cliente Prisma ya conoce las columnas nuevas). Se resuelve con `pnpm db:migrate` cuando el dueño lo decida.

## 13. Laboratorio HTTPS release: no realizado (condición de F02-F)

El laboratorio usa el binario debug por loopback HTTP (permitido solo en debug). El release exige HTTPS y no hay certificado de laboratorio de confianza; no se relajó TLS, no se usó `accept-invalid-certs` ni se tocaron los controles de confianza del equipo. Queda como condición de F02-F.

## 14. Laboratorio integrado (`apps/local-runtime/scripts/commerce-lab.mjs`)

Backend real (routers de dispositivos, comercial y POS) sobre PostgreSQL desechable, empresa sintética, dos terminales Windows (dos identidades y dos almacenes), POS en línea, cajero y supervisor, sucursal, catálogo, series, cupos, impuestos y perfil de comprobante.

Resultado: **COMMERCE LAB OK** (S0, L1-2 y L3-9 por terminal, L10 a L28, I1).

| Paso | Resultado |
|---|---|
| S0 | Base, empresa, terminales y POS en línea preparados |
| 1-2 | Ambas terminales aprovisionadas; la primera sincronización instala catálogo, cupo y rango de folios |
| 3-9 | Sin conexión: caja abierta, ventas en efectivo con folio y comprobante, movimiento de efectivo; Caja 1 cuenta y cierra |
| 10 | Tras reiniciar, las ventas siguen y las operaciones esperan entrega |
| 11 | Ventas en línea del mismo producto controlado durante la entrega, sin reintentos |
| 12-14 | El servidor aplicó las 6 operaciones y la respuesta se perdió (conexión cortada tras el commit): la terminal marca 0 consolidadas (`UNREACHABLE`) y reintentará |
| 15 | "Sincronizar ahora" reenvía; acuses firmados verificados; todo consolidado |
| 16-19 | Una orden, un pago y un movimiento de efectivo por operación, sin duplicados; origen `OFFLINE_DEVICE` y hora de cobro original |
| 20 | Movimientos de existencias -1 y -2 para lo vendido sin conexión, cupo consumido 3, ventas en línea con sus propios movimientos; sucursal 20 -> 14 |
| 21-23 | Folios idénticos a los locales; caja central cerrada con el conteo del dispositivo; snapshot de comprobante y hash conservados |
| 24 | Revocación administrativa sin conexión; venta posterior; la reconexión devuelve 410 y la caja muestra la recuperación |
| 25 | Autorización en la caja; paquete por red: "6 operaciones. Aplicadas 5, en conciliación 1" |
| 26 | La venta posterior a la revocación queda como `AFTER_REVOCATION`; aceptarla tras revisión la importa una sola vez; decisiones en el historial |
| 27 | El mismo paquete otra vez desde la caja y subido como archivo en el ERP: `replayed`, mismas respuestas |
| 28 | Todos los efectos (órdenes, pagos, comprobantes, movimientos, cajas, existencias, bandeja) sin cambio tras repetir todo |
| I1 | Venta de la empresa A reenviada con un dispositivo de la empresa B: `REJECTED_AUTH` `SCOPE`, 0 órdenes en B; cada empresa ve solo lo suyo |

Primera sincronización: 1.9 s. Las ventas en línea que coincidieron con ella tardaron 1.4-1.9 s (arranque en frío, serializadas en el mismo bloqueo de número de orden), sin reintentos.

Capturas (locales, no versionadas): ERP `.e2e/shots/f02e-{center,op,recovery,revoke}-{light,dark}-{desktop,mobile}.png`; caja `%TEMP%/runly-f02e-shots/f02e-till-{consolidated,revoked-recovery,recovery-delivered}-{light,dark}.png`.

## 15. Pruebas y regresiones

| Suite | Resultado |
|---|---|
| PostgreSQL real POS (`scripts/test-pos-commercial-postgres.mjs`) | 23/23; deriva de esquema 0 |
| PostgreSQL dispositivos y sincronización (incluye ampliación de capacidades) | 26/26 |
| Commerce canónica (`scripts/test-commerce-current-schema.mjs`) | 241: 240 pasan, 0 fallan, 1 omitida |
| API POS | 82/82 |
| Offline (`packages/offline`) | 139/139 |
| Local Identity | 36/36 |
| SDK | 103/103 |
| Runtime Rust (cada variante) | 68 pasan, 0 fallan, 5 ignoradas (59 debug + `cart` 9 en release, ver riesgo 6) |
| `commerce-lab.mjs` (F02-E) | OK |
| `till-lab.mjs` (F02-C) | 30/30 OK (fixture y Y1 cambiados, sección 19) |
| `receipt-lab.mjs` (F02-D) | 21/21 OK |
| `pos-lab.mjs` (F02-B) | OK |
| Banco de volumen y simulación de 30 días | OK |
| Build web | Compila |
| Lint (archivos tocados) | Sin errores |
| Navegador (ERP) | Centro, detalle, recuperación y revocación en claro, oscuro, escritorio y móvil, con respuestas interceptadas |
| Fallas heredadas | `notes-storage-gate` sin cambios (bloqueo de distribución, sección 17) |

**Latencia de venta offline en release:** `till-lab` P1 tiene mediana de 118-123 ms y `receipt-lab` P4 da MANUAL 111 / AUTO 135 ms, contra 80-82 ms en F02-D. Sigue bajo el límite de 300 ms. Una prueba A/B con el mismo binario, con y sin el panel de sincronización, dio 122 y 121 ms, así que el panel no es la causa. No se identificó la causa (ese día la máquina corría además los contenedores del banco). Queda pendiente de investigación.

El primer intento de `till-lab` en release falló porque `cargo test --release --test cart` había recompilado el binario del laboratorio sin el identificador `f02c-lab`. Se recompiló con el comando documentado y pasó.

## 16. Devoluciones: diseño de F02-E2 (bloqueadas)

Se mantienen los 12 requisitos del informe F02-D (sección 20). Lo que F02-E añade al diseño:

1. Operación `commerce.refund.commit` con `dependsOn` a la venta; la instancia la deja en `WAITING_DEPENDENCY` hasta que la venta esté `APPLIED`, y en conciliación si la venta terminó `RESOLVED` o rechazada.
2. Identidad permanente propia y folio de serie `REFUND`, con el mismo tratamiento de conflicto de identidad y de folio.
3. Reverso de existencias como movimiento compensatorio `refund:<devolución>:<línea>` (`reversalOfId` al movimiento de la venta), nunca editando el original; reingreso al cupo solo si sigue ACTIVO.
4. Efectivo: `REFUND_OUT` ligado; el cierre lo suma en su resumen y el mismo control `CLOSE_MISMATCH` aplica.
5. Una devolución de una terminal revocada viaja solo por recuperación supervisada y siempre requiere revisión.
6. Límite acumulado por línea verificado también en la instancia (no solo en el dispositivo).

## 17. Riesgos residuales y bloqueos

1. Throughput de 23-28 operaciones/s por terminal: un atraso de 10 000 ventas tarda ~6 min (sección 10).
2. El secreto de recuperación queda en la instancia hasta cancelar; propuesta: borrarlo a los 30 días de la importación.
3. El operador de cada operación no se coteja contra los usuarios del grant en la instancia.
4. `commerce.folio.issue` no se importa (los folios llegan con su venta).
5. Las dos terminales del laboratorio operaron alternadas (un perfil WebView2 por laboratorio); la concurrencia entre lotes se probó en PostgreSQL (dos lotes simultáneos del mismo contenido), no con dos binarios simultáneos.
6. Defender bloqueó el binario de prueba debug `cart` (os error 225) en esta máquina; se ejecutó en release (9/9). No se cambió la configuración del antivirus.
7. Centro de conciliación probado en navegador con respuestas sintéticas interceptadas (base de desarrollo sin migración).
8. Sin impresora física (heredado).
9. Migraciones aplicadas solo en bases desechables propias.
10. Venta offline en release con mediana de 111-135 ms, contra 80-82 ms en F02-D; causa no identificada (sección 15).

Bloqueo de distribución (heredado, sin cambios, instalador sin modificar): **`notes-storage-gate`** falla porque `setup-external.mjs` ejecuta `prisma migrate deploy` antes de la compuerta de Notes Storage. Afecta la distribución del instalador externo, no al runtime POS. Responsable: el dueño de `infra/installer`.

## 18. Edge (notas) y propuesta de F02-F

Edge reutiliza sin cambios: la bandeja duradera, los acuses firmados, la recuperación supervisada y el centro de conciliación. Un Edge local sería otro destino de `sync/commerce` con su propia clave de instancia fijada en las terminales; la instancia central recibiría los lotes del Edge con el mismo contrato (operación, hash, dependencias), conservando el `deviceId` de origen.

Condiciones para iniciar F02-F:

1. Laboratorio HTTPS release con un certificado de laboratorio de confianza aislado del equipo.
2. Migración aplicada a una base de staging autorizada y validación del centro de conciliación con datos reales de staging.
3. Prueba con dos binarios simultáneos (perfiles WebView2 separados).
4. Decisión sobre el secreto de recuperación (riesgo 2) y el cotejo de operadores (riesgo 3).
5. `notes-storage-gate` resuelto antes de cualquier distribución.

## 19. Archivos

- Servidor: `prisma/schema.prisma`, `prisma/migrations/20270131000000_pos_commerce_sync/`; `apps/api/src/routes/pos/{pos-commerce-import-service.js, pos-commerce-recovery-service.js, pos-commerce-reconciliation-service.js}` (nuevos), `pos-commercial-routes.js`, `pos-v2-routes.js`, `__fixtures__/offline-terminal.js`, `__tests__/pos-commerce-sync-postgres.test.js`; `apps/api/src/routes/offline-devices.js`, `apps/api/src/services/offline-device-service.js`, `__tests__/offline-device-postgres.test.js`; `apps/api/src/routes/catalog/catalog-commerce-stock.js`; `apps/api/scripts/offline-real-backend.mjs`; `scripts/test-pos-commercial-postgres.mjs`, `scripts/bench-pos-commerce-sync.mjs` (nuevo).
- SDK y ERP: `packages/sdk/src/domains/{pos-commercial.js, offline-devices.js}`; `runly.identity/screens/{CommerceSyncPanel.jsx, CommerceOpDialog.jsx, CommerceRecoveryDialog.jsx, commerceSyncShared.jsx}` (nuevos), `DevicesScreen.jsx`; `runly.pos/retail/{RetailOrdersScreen.jsx, components/OrderDetailDialog.jsx}`.
- Runtime: `src/{commerce_cmd.rs (nuevo), commands.rs, lib.rs, identity.rs, runtime.rs}`, `src/store/{commerce_sync.rs, sql/007_commerce_sync.sql (nuevos), migrations.rs, mod.rs, sync.rs, docs.rs}`, `tests/{commerce_sync.rs (nuevo), store.rs}`, `build.rs`, `permissions/`; `ui/{sync.js (nuevo), index.html}`.
- Laboratorios: `scripts/commerce-lab.mjs` (nuevo), `scripts/till-lab.mjs`.

Aserciones modificadas (ninguna para ocultar una regresión):

- `till-lab.mjs` fixture: la empresa del laboratorio no tenía método de pago en efectivo, así que con F02-E sus ventas iban (correctamente) a conciliación `NO_CASH_METHOD`. Se agrega el método, como lo tiene cualquier empresa que cobra en efectivo.
- `till-lab.mjs` Y1: antes afirmaba que al reconectar no se enviaba ninguna operación comercial (todas PENDING). Con F02-E la reconexión las entrega: ahora afirma que todas quedan confirmadas, con un comprobante central por venta local y la caja cerrada de la terminal 1 en el servidor.
- `tests/store.rs`: la migración hipotética de versiones futuras pasa a v8 porque v7 existe.
