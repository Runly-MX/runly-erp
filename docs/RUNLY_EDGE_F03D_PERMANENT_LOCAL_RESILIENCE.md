# Runly Edge F03-D: operación local permanente, contingencia comercial, respaldos y recuperación ante desastre

Fecha: 2026-12-10. Rama `main`, sin push, sin despliegue, sin publicación.
SHA inicial `4c864170f` (cierre de F03-C). SHA final: ver sección 12.

Este documento cierra F03-D. Todo corre en una sola máquina por loopback, con
PostgreSQL desechables (contenedores propios etiquetados), claves sintéticas y
datos sintéticos. No certifica una red física, hardware de punto de venta ni
producción. No se aplicó ninguna migración a la base compartida: F03-D no agrega
migraciones de Prisma.

Niveles de evidencia:

- **Servidor**: rutas y servicios reales sobre PostgreSQL desechable.
- **Navegador**: Chromium real con sesión contra la API real.
- **Runtime**: binario Windows release-lab real (`runly_local_runtime.exe`) conducido por CDP.
- **Integración**: procesos reales (central, Edge, cajas) hablando por HTTPS.
- **Hardware físico**: ninguno.

## 1. Resumen

- **Checkpoint 0.** Se cerraron las condiciones de F03-C:
  - rotación real de generación;
  - retiro de clave con autoridad de recuperación independiente;
  - vencimiento real de la delegación con el paso del tiempo, sin tocar el reloj;
  - panel central probado en navegador con sesión;
  - medición de ventas centrales en línea mientras uno o dos Edges consolidan.
- **Checkpoint 1.** Un Edge permanente se crea desde cero, sin nube:
  - empresa, sucursal, administrador, operadores, terminales, catálogo con impuestos, existencias por ledger y series;
  - dos cajas Windows;
  - restablecimiento de administrador y retiro de clave operativa autorizados por la custodia raíz, sin credencial universal.
- **Checkpoint 2.** Contingencia supervisada.
  - Si el Edge cae, una caja preparada vende con el motor autónomo de F02, con cupo reservado por el Edge y folios de contingencia exclusivos.
  - Al volver, entrega todo una sola vez. Probado en modo permanente y en modo híbrido, con consolidación central.
- **Checkpoint 3.** Respaldo y recuperación:
  - respaldos cifrados y autenticados, con autoridad de recuperación independiente y retención;
  - restauración en cuarentena (`RECOVERY_REQUIRED`) con rotación de clave;
  - recuperación de las operaciones posteriores al respaldo desde las cajas;
  - reemplazo de servidor con prevención de doble autoridad.
  - Laboratorio de desastre permanente e híbrido, con respaldo dañado y respaldo de otra empresa.
- **Producción: NO APTO** (sección 11).

## 2. Commits propios

| SHA | Contenido |
|---|---|
| `d98d2cd23` | Checkpoint 0: rotación de generación, confianza central fijada con retiro de clave, piso de reloj, laboratorio de vencimiento real |
| `e8ff4583d` | Checkpoint 0: routers de dispositivo y de Edge montados antes de la guarda de sesión; aceptación revisada guardada como `ACCEPT_REVIEWED`; rotación en el panel; laboratorio de panel en navegador |
| `9ffd3f5c2` | Checkpoint 0: medición de ventas centrales con 0, 1 y 2 Edges consolidando |
| `f6f008a48` | Checkpoint 1: Edge permanente desde cero |
| `72d7a1316` | Checkpoint 2: contingencia supervisada |
| `a036c549f` | Checkpoint 3: respaldos, restauración, reemplazo de servidor, superficies mínimas |

Los commits de juegos intercalados (`d69cedc35`, `4089da9fb`, `09b0d2ec6`) son de otra sesión y no se tocaron.

## 3. Checkpoint 0: condiciones de F03-C

`apps/api/scripts/verify-edge-f03d-cp0.mjs` (servidor + integración):

- G1–G4: rotación real de generación.
  - Las delegaciones de la generación anterior quedan `RETIRED` con el instante y no se libera existencia ni folio.
  - La venta sellada antes del retiro consolida.
  - La sellada después va a conciliación y se acepta solo por revisión explícita.
  - La delegación vieja se rechaza (`FENCED`) incluso repetida y tras reinicio.
- K1–K4: rotación ordinaria de clave central (k1 → k2 endosada) y retiro por compromiso.
  - La central rehúsa firmar con la clave retirada.
  - El Edge aplica la actualización firmada por la autoridad de recuperación, rechaza delegaciones y acuses de la clave retirada y rechaza el retroceso de confianza (`TRUST_ROLLBACK`).
- E1–E2: vencimiento real de la delegación por paso del tiempo (TTL corto, reloj del sistema intacto).
  - Vencida la delegación, venta y corte se rechazan sin efecto.
  - Una renovación autorizada confirma la misma venta y el mismo corte una sola vez.

`apps/api/scripts/verify-edge-central-panel.mjs` (navegador con sesión, API real, PostgreSQL propio, Edge híbrido vinculado) P0–P8:

- registro, código de un solo uso, aprobación por huella, delegación de existencias y folios;
- rotación de generación desde el panel, aceptación revisada desde conciliación;
- rol de solo lectura sin acciones (403);
- revocación «Perdido o robado» con ventana de recuperación;
- sin errores de página ni 5xx, capturas claro y oscuro.

Defectos encontrados y corregidos:

- los routers de dispositivo y de Edge quedaban detrás de la guarda de sesión;
- la aceptación revisada se guardaba como `ACCEPT` y violaba el CHECK.

Rendimiento (`verify-edge-central-load.mjs`; dos cajas centrales venden una venta por solicitud mientras 0, 1 o 2 Edges híbridos consolidan):

| Ventana | Duración | p50 | p95 | Máx. | CPU proceso | CPU BD | Conexiones BD pico | Errores / reintentos |
|---|---|---|---|---|---|---|---|---|
| Sin consolidación (antes de 100) | — | 47 ms | 57 ms | 94 ms | 75 % | 35,5 % | 4 | 0 / 0 |
| 1 Edge, 100 ventas | 7,5 s | 68 ms | 82 ms | — | — | — | — | 0 / 0 |
| 2 Edges, 100 cada uno | 12 s | 109 ms | 133 ms | — | — | — | — | 0 / 0 |
| Sin consolidación (antes de 1000) | — | 54 ms | 65 ms | — | — | — | — | 0 / 0 |
| 1 Edge, 1000 ventas | 90,4 s | 87 ms | 104 ms | 155 ms | 61 % | 38,6 % | 6 | 0 / 0 |
| 2 Edges, 1000 cada uno | 128 s | 121 ms | 155 ms | 189 ms | 59 % | 40,2 % | 7 | 0 / 0 |

Conservación: cada Edge consumió exactamente lo delegado y la existencia central quedó en el valor esperado. Las celdas «—» no se midieron en esa ventana.

## 4. Checkpoint 1: Edge permanente desde cero

**Arranque sin nube.**

- `edge.mjs bootstrap` crea, sobre una base **vacía**, empresa, sucursal, administrador inicial, tres roles POS (cajero, supervisor, administrador), ajustes y forma de pago.
- Luego inicializa la identidad `PERMANENT`.
- Rehúsa una base con datos (`DATABASE_NOT_EMPTY`) y contraseñas débiles.

**Administración local** (`edge-local-admin.js`): operadores con rol, terminales, productos con precio e impuesto (16 % y exento), existencias solo por ajuste del ledger (idempotente por `requestId`, sobregiro rechazado) y series de folios por caja.

**Recuperación por custodia.** La custodia raíz vive fuera del directorio de datos.

- `admin-reset` reemplaza la contraseña de un administrador.
- `recover-key` retira la clave operativa:
  - clave nueva y generación + 1;
  - actualización `RETIRE` firmada por la raíz, que las cajas aplican al renovar.
- Sin custodia, con otra custodia o con una «custodia» dentro del directorio de datos, todo se rechaza.

Laboratorio `edge-permanent-lab.mjs` P1–P8 y P7b, con dos binarios Windows por el asistente real:

- venta con impuestos, último artículo disputado por dos cajas, renovación sin central y reinicio;
- credenciales comunes rechazadas, restablecimiento de administrador y retiro de clave;
- la venta hecha entre el retiro y la renovación queda pendiente y luego se verifica una vez;
- un proxy propio niega la salida a internet (P8). No se tocó el firewall global.

## 5. Checkpoint 2: contingencia comercial supervisada

**Diseño.**

- Se reutiliza el motor autónomo de F02 (cupos, `CONFIRMED_LOCAL`, outbox). Con la contingencia activa, `edge_mode()` es falso y la caja vende como en F02.
- **Concesión (P0).**
  - `POST /edge/terminals/:id/contingency` reserva cupos con vencimiento sobre el ledger del Edge (`pos-quota-service`, `committedQuota`); lo reservado deja de estar disponible para las ventas conectadas.
  - La caja instala cupos y un arrendamiento de folios de propósito `CONTINGENCY` (`edge_contingency_prepare`).
- **Folios exclusivos (P0).**
  - `folio_take` usa solo arrendamientos del propósito vigente.
  - El rango de contingencia está más allá del rango normal y la numeración solo crece.
  - El remanente normal no usado es un hueco explicado.
- **Máquina de estados**, visible por `edge_contingency_status`:
  - `EDGE_CONNECTED`, `EDGE_UNREACHABLE`, `RECOVERY_REQUIRED`, `CONTINGENCY_READY`, `CONTINGENCY_ACTIVE`, `RECONCILING`, `EDGE_RESTORED`, `BLOCKED`.
- **Activación supervisada.** Requiere ID y PIN de supervisor en la caja. Sin supervisor o con PIN incorrecto se rechaza.
- **Resultados desconocidos.** Una caja con operaciones sin resultado confirmado queda `BLOCKED (UNKNOWN_RESULTS_PENDING)` y no activa. Esas operaciones se quedan pendientes para el Edge y nunca se repiten localmente.
- **Efectivo.** Cada venta de contingencia queda ligada a la sesión de caja padre (`contingency_sale.parent_session_id`) y a la contingencia.
- **Devoluciones restrictivas.** Bloqueadas en contingencia (`REFUND_BLOCKED_IN_CONTINGENCY`).
- **Rechazos del Edge.** Una venta de contingencia que el Edge rechaza pasa a `IN_RECONCILIATION`; nunca se anula, porque el dinero ya se cobró.
- **Regreso seguro.**
  - `edge_contingency_return` entrega todo por el canal fijado.
  - El Edge consume el cupo de contingencia por venta (`p.contingency`), incluso con existencias compartidas.
  - El modo Edge se reanuda solo cuando todo consolidó.
- **Corrección incluida.** Una venta en modo Edge ya no registra consumo de cupo de terminal (contaminaba el cupo de contingencia).

**Laboratorios.**

- `edge-permanent-lab.mjs` C1–C5:
  - concesión 5 + 3 y venta conectada por encima de lo libre rechazada;
  - caja con resultado desconocido `BLOCKED`;
  - activación con supervisor, venta `CONFIRMED_LOCAL` con folio de contingencia y cupo excedido rechazado;
  - devolución bloqueada; contingencia que sobrevive a reiniciar la caja;
  - regreso con 2 ventas / 2 órdenes, cupo consumido 3/5 y ledger −3;
  - venta normal posterior con folio mayor.
- `edge-hybrid-pos-lab.mjs` HC1–HC3:
  - el Edge híbrido reserva unidades delegadas (`inventory.reserve` ahora delegado por la central);
  - la caja vende 2 en contingencia;
  - al volver, el Edge consolida y la central aplica una sola vez (órdenes 20/20, delegación consumida 20, existencia central 50 → 30).

## 6. Checkpoint 3: respaldos y recuperación ante desastre

**Formato** (`apps/api/src/edge/edge-backup.js`, `runly.edge-backup/v1`). Contenido: volcado `pg_dump -Fc` de la base del Edge más los archivos de identidad y claves, leídos por el almacén de claves.

- **Confidencialidad.**
  - AES-256-GCM con clave de datos aleatoria.
  - La clave de datos se envuelve (X25519 + HKDF-SHA256 + AES-256-GCM) a la clave pública de **recuperación**.
  - La clave de recuperación se genera aparte (`edge.mjs recovery-keygen`). La mitad privada se guarda fuera de línea, separada del equipo y de la custodia raíz.
  - No depende de DPAPI: el respaldo se restaura en otra máquina.
- **Autenticidad.**
  - El manifiesto se firma con la clave operativa del Edge e incluye la identidad firmada por la raíz que nombra esa clave.
  - La restauración verifica raíz → identidad → clave → firma **antes** de descifrar.
- **Integridad.** SHA-256 del cifrado y del claro en el manifiesto firmado, más las etiquetas GCM.
- **Retención.** `--keep N` conserva los N respaldos más recientes de ese Edge y nunca toca archivos ajenos.
- **Escritura atómica.** Archivo temporal y renombrado.

**Restauración** (`edge.mjs restore`). Necesita tres cosas: el respaldo, la clave privada de recuperación y la custodia raíz.

- Rechaza, sin modificar nada:
  - respaldo dañado o truncado: `BACKUP_DAMAGED`;
  - respaldo de otro Edge u otra empresa: `BACKUP_OTHER_EDGE`;
  - clave de recuperación equivocada: `RECOVERY_KEY_MISMATCH`;
  - directorio ocupado: `ALREADY_INITIALIZED`;
  - base con tablas: `DATABASE_NOT_EMPTY`.
- Restaura la base y los archivos.
- **Rota la clave operativa** (generación + 1, `RETIRE` firmado por la raíz) para que el servidor nuevo y el viejo no coexistan como dos autoridades.
- Deja el Edge en `RECOVERY_REQUIRED`.

**Cuarentena** (`edge-recovery.js`).

- El Edge publica `restore {restoreId, since}` en su identidad pública.
- Mientras dura:
  - las operaciones comerciales nuevas, hechas después de la restauración, no reciben respuesta y quedan pendientes en la caja;
  - la administración de existencias, catálogo, contingencia y folios responde `EDGE_RECOVERY_REQUIRED`.
- El administrador ve lo entregado por caja desde el respaldo y cierra la recuperación (`POST /edge/admin/recovery/complete`, auditado).

**Recuperación de operaciones posteriores al respaldo** (cajas).

- Al ver un `restoreId` nuevo, la caja primero **re-declara sus arrendamientos de folios** (`/offline-devices/sync/folio-reattest`, firmado, solo en cuarentena).
  - El emisor restaurado registra los rangos que el respaldo perdió:
    - solo en la serie de esa caja;
    - sin traslape;
    - moviendo el contador después del rango.
- Después vuelve a encolar las operaciones confirmadas desde `since` (con 10 min de margen de reloj).
  - El Edge responde `DUPLICATE` a lo que ya tenía y aplica lo demás con los mismos ids, folios y contenido.
- Toda solicitud de arrendamiento lleva además la marca más alta de la caja (`highWater`): un emisor restaurado nunca otorga un rango por debajo.

**Reemplazo de servidor híbrido.**

- La central rechaza la sincronización del Edge restaurado (`EDGE_UNAUTHENTICATED`) hasta que un administrador aprueba el reemplazo (`POST /edge-central/admin/edges/:id/replace`; panel: «Reemplazar servidor»).
- Para aprobarlo, el administrador presenta la identidad nueva firmada por la raíz enrolada al vincular.
- La central entonces:
  - cambia la clave;
  - pasa a la siguiente generación y retira las delegaciones anteriores;
  - delega solo a la clave nueva.
- Repetir la aprobación se rechaza (`SAME_KEY`).
- El servidor viejo, si vuelve, queda rechazado.

**Almacén de claves** (`edge-keystore.js`). Respaldo y restauración leen y escriben secretos solo por esta interfaz. Hoy es un almacén de archivos (escritura atómica, modo de propietario, solo nombres conocidos), sustituible por DPAPI/TPM sin tocar respaldo ni restauración.

**Laboratorio permanente** (`edge-permanent-lab.mjs`, D1–D6):

| Paso | Resultado |
|---|---|
| D1 | 3 respaldos con retención 2: queda 2, sin nombres de producto ni administrador en claro, auditados; 211 KB en 0,6 s |
| D2 | Respaldo dañado, de otra empresa (segunda empresa real en otra base), clave equivocada y base ocupada: rechazados; destino intacto |
| D3 | Restauración en directorio y base nuevos, misma dirección y CA: generación 2 → 3, `RECOVERY_REQUIRED`, huella de esquema coincide |
| D4 | Las cajas renuevan (`kid` nuevo) y re-entregan: 2 operaciones posteriores al respaldo recuperadas, 0 perdidas; existencias iguales a antes de la pérdida; ajuste de existencias en cuarentena: 409 |
| D5 | Venta nueva en cuarentena: `PENDING_VERIFICATION`, sin consumo; cierre de recuperación auditado; la venta retenida se confirma una vez; administración restablecida |
| D6 | El servidor viejo arrancado otra vez (clave retirada) no puede confirmar: la venta queda pendiente y el servidor nuevo la confirma una vez |

**Laboratorio híbrido** (`edge-hybrid-pos-lab.mjs`, HD1–HD4):

| Paso | Resultado |
|---|---|
| HD1 | Respaldo; venta posterior que llega a la central antes de la pérdida |
| HD2 | Restauración en servidor nuevo: la central rechaza su sincronización hasta aprobar el reemplazo; repetido: `SAME_KEY` |
| HD3 | El arrendamiento concedido después del respaldo se re-declara y la venta posterior se re-entrega; la central no aplica nada dos veces (órdenes 21/21, consumo 22/22) |
| HD4 | El servidor viejo vuelve: la central lo rechaza; el nuevo sigue vendiendo y consolidando |

**Defecto encontrado por el laboratorio híbrido y corregido.** Una venta del rango concedido después del respaldo se rechazaba en el Edge restaurado (`LEASE_INVALID`). Lo resuelve la re-declaración de arrendamientos.

**RPO y RTO medidos (loopback, base de ~211 KB).**

- RTO:
  - permanente: restauración 2,1–2,3 s; servicio en 2,7–2,9 s;
  - híbrido: restauración 2,6–2,7 s, más la aprobación central.
- RPO:
  - operaciones de caja: 0 perdidas (2 de 2 recuperadas);
  - cambios de administración del Edge posteriores al respaldo (productos, ajustes, operadores): se pierden hasta el último respaldo.

**Prueba unitaria.** `edge-backup.test.js` cubre ida y vuelta, cifrado alterado, manifiesto falsificado, truncado, otro Edge, clave equivocada, clave privada usada como destinataria y retención.

## 7. Superficies mínimas

- **Edge** (`/edge/admin`): sección «Recuperación tras restauración». Muestra estado, respaldo, generación y entregas por caja, con «Cerrar recuperación» confirmado con motivo.
- **POS** (espacio Edge): botón «Contingencia» con estado y motivo, y estas acciones:
  - «Preparar contingencia»;
  - «Activar con supervisor» (ID y PIN);
  - «Volver al Edge».
- **ERP** (Identidad > Dispositivos > Edge de establecimiento): acción «Reemplazar servidor», que recibe el paquete público que imprime la restauración.

Las tres superficies se construyeron y pasan lint o la verificación de sintaxis. **No se condujeron en un navegador ni en la caja durante los laboratorios**: los laboratorios invocan los mismos comandos y rutas directamente.

## 8. Desviaciones respecto de lo pedido

1. **Serie de contingencia.**
   - Es un **arrendamiento exclusivo** de propósito `CONTINGENCY` sobre la serie de dispositivo de la caja, no una serie separada.
   - Una serie aparte requería migración de Prisma, por el índice único `(terminal_id, issuer) WHERE ACTIVE`.
   - La exclusividad se cumple: ninguna venta normal usa ese rango y ninguna de contingencia usa el normal.
   - Costo: un hueco en la numeración normal.
2. **Sesión de contingencia.** Es un **segmento** de la sesión padre (cada venta ligada a la sesión padre y a la contingencia), no una sesión hija con su propio corte.
3. **Devoluciones en contingencia.** **Bloqueadas por completo**, en lugar de permitir un subconjunto restrictivo.
4. **Laboratorios con esquema desnudo.** Las bases se crean con `prisma migrate diff`, sin CHECKs ni índices parciales de las migraciones. Igual que en F03-C.
5. **Restauración en el mismo motor.** Usa una base nueva dentro del mismo contenedor PostgreSQL del laboratorio, no otra máquina.
6. **Respaldos manuales.** Se ejecutan por línea de comandos: no hay programador ni servicio de respaldo.

## 9. Abierto y límites

- **B3-19 y S8 sin cambios.** No se reinterpretaron.
  - El censo estricto de conexiones de WebView2 sigue fallando en `edge-pos-lab` (conexión de `msedgewebview2.exe` a una dirección de Microsoft).
  - `edge-permanent-lab` lo reporta solo como información.
- **Red y hardware físicos.** Ninguno: loopback, una máquina, sin impresora ni cajón.
- **Superficies.** Sección 7: construidas, no conducidas.
- **Cuarentena por reloj de la caja.** Decide «nueva» por el reloj de la caja frente al instante de restauración. Un reloj de caja muy adelantado puede retener operaciones viejas: quedan pendientes, no se pierden. Un reloj muy atrasado podría dejar pasar una nueva como re-entrega.
- **Asignaciones centrales posteriores al respaldo.** Existencias y folios delegados al Edge híbrido después del respaldo no se ejercitaron tras una restauración.
- **Marca `highWater`.** Se implementó, pero ningún laboratorio llegó a pedir un arrendamiento nuevo tras restaurar. La re-declaración sí se ejercitó (HD3).
- **Almacén de claves.** Solo existe la implementación de archivos: ni DPAPI ni TPM.
- **Respaldo programado y copia fuera del equipo.** Responsabilidad operativa, documentada en el runbook.

## 10. Regresiones

Antes de correrlas:

- SHA-256 del binario release-lab: `4bce1a1a1b6af8c2969d70ea1b505ecaa9a35289625266c752663596866f35ae`;
- esquema del almacén de la caja: v11 (`011_contingency`);
- sin migraciones nuevas de Prisma: la última sigue siendo `20270212000000_edge_central_sync`.

Pruebas unitarias:

- Rust: todas las suites en verde. Se adaptaron tres pruebas de actualización v5/v6/v7, que escribían filas con el código actual sobre esquemas viejos, para el nuevo `folio_lease.purpose`. La actualización sigue verificándose.
- JS: edge, edge-central y local-identity 46/46. El caso de matriz de autoridad se actualizó porque `inventory.reserve` ahora está implementado.

Binario debug `target-pos` reconstruido antes de los laboratorios nativos (SHA-256 `6f7ea5406fcb0df4c9f949f30ec483e88eeebafbe07d7e970a1cbe68d2d50496`). Una primera corrida con el debug anterior falló en `till-lab` por `SCHEMA_TOO_NEW` (datos v11 sobre binario v10); se repitió completa con el binario nuevo.

| Laboratorio | Nivel | Resultado |
|---|---|---|
| `verify-edge-service` | Servidor | PASS (E8 actualizado: `stock-quotas` responde lista vacía sin concesión de contingencia, cambio deliberado de F03-D) |
| `verify-edge-commerce` | Servidor | PASS (C2 actualizado por el mismo cambio) |
| `verify-edge-events` | Servidor | PASS 8/8 |
| `verify-edge-central` | Integración | PASS 12/12 |
| `verify-edge-multi` | Integración | PASS |
| `verify-edge-f03d-cp0` | Integración | PASS 11/11 |
| `verify-edge-central-panel` | Navegador | PASS P0–P8 |
| `edge-permanent-lab` | Runtime | PASS 20/20 (P, C, D) |
| `edge-hybrid-pos-lab` | Runtime | PASS 15/15 (H, HC, HD) |
| `pos-lab` | Runtime | 57 OK, 0 FAIL |
| `till-lab` | Runtime | 31 OK, 0 FAIL |
| `receipt-lab` | Runtime | 21 OK, 0 FAIL |
| `commerce-lab` | Runtime | 23 OK, 0 FAIL |
| `refund-lab` | Runtime | 21 OK, 0 FAIL |
| `edge-pos-lab` | Runtime | 48 OK, 1 FAIL: B3-19 (sin cambios) |
| `edge-lab` | Runtime | 22 OK, 1 FAIL: S8 (censo WebView2, sin cambios); en la corrida anterior 23/23 |

Los dos FAIL son las condiciones abiertas B3-19 y S8: conexiones de `msedgewebview2.exe` a direcciones de Microsoft. No se ocultan ni se reinterpretan.

## 11. Dictámenes

| Área | Dictamen | Base |
|---|---|---|
| Rotación de generación | APTO | G1–G4, P4–P5 en navegador |
| Retiro de clave con autoridad independiente | APTO | K1–K4 (central), P7 (Edge), D3–D6 (restauración) |
| Vencimiento real de delegación | APTO | E1–E2 sin tocar el reloj |
| Panel central en navegador | APTO | P0–P8 con sesión y roles |
| Rendimiento central durante consolidación | APTO CON CONDICIONES | p95 ≤ 155 ms con dos Edges y 1000 ventas; loopback |
| Edge permanente desde cero | APTO | P1–P8 |
| Recuperación de administrador sin credencial universal | APTO | P6 |
| Contingencia (permanente) | APTO CON CONDICIONES | C1–C5; desviaciones 1–3 |
| Contingencia (híbrida) | APTO CON CONDICIONES | HC1–HC3 |
| Respaldos cifrados y autenticados | APTO | D1, prueba unitaria |
| Restauración y cuarentena | APTO CON CONDICIONES | D2–D5; cuarentena por reloj de caja |
| RPO/RTO | APTO CON CONDICIONES | Medidos en loopback con base pequeña |
| Reemplazo de servidor y doble autoridad | APTO | D6, HD2, HD4 |
| Migración de confianza de las cajas | APTO | D4, HD3 |
| Almacén de claves | APTO CON CONDICIONES | Abstracción; solo archivos |
| Superficies mínimas Edge/POS/ERP | APTO CON CONDICIONES | Sin conducción en navegador ni caja |
| B3-19 / S8 | ABIERTO | Sin cambios |
| Inicio de F03-E | APTO CON CONDICIONES | Solo con autorización explícita |
| Producción | **NO APTO** | Sin red física, sin hardware, sin instalación nativa del Edge, B3-19 abierto, superficies sin QA |

## 12. Cierre

Runbooks en `docs/RUNLY_EDGE_RUNBOOKS.md`. Anexo 37 en el plan maestro.

SHA final: `0f761ae3c` (este documento, los runbooks y el anexo) más este ajuste del SHA. Sin push, sin despliegue, sin publicación.
