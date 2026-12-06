# Runly POS F02-A: fundación comercial, series de folios e integridad transaccional

Fecha: 2026-12-05. SHA inicial de referencia: `73c5bf3ca` (F01-E); HEAD al empezar: `4c74bab08` (incluye trabajo ajeno de Home). Commits propios de F02-A: `88a44e05f`, `d16bc4b93`, `c1e184966`, `9a5932f3b` y el commit de este informe. Nada se publicó, no hubo push, no se tocaron bases reales ni VPS. No se habilitan ventas offline.

## 1. Dictámenes

| Área | Dictamen | Fundamento |
|---|---|---|
| ADR-05 (series, rangos, no traslape) | APTO | PostgreSQL real: restricción de exclusión, índices únicos, emisión concurrente; SQLite: rangos, época, agotamiento |
| Identidad comercial permanente | APTO CON CONDICIONES | Tabla permanente y veredictos probados; aún no hay endpoint de importación (F02-E) |
| Folios online | APTO CON CONDICIONES | Integrado al comprobante de venta y reembolso del POS en línea, solo con serie creada; falta pantalla/endpoint de administración de series |
| Emisión local | APTO CON CONDICIONES | Folio + journal en una transacción; probado con concurrencia, disco lleno, retry; sin comando de UI ni arrendamiento por red |
| Compatibilidad histórica | APTO | Migración aplicada sobre esquema anterior con comprobantes: números intactos, sin folios, sin deriva con Prisma |
| Concurrencia | APTO | 40 emisiones concurrentes en PG (densas, sin duplicados); 200 en 4 hilos SQLite |
| Restauración | APTO CON CONDICIONES | Restaurar eleva la época y bloquea la emisión hasta un arrendamiento nuevo; un disco clonado sin conexión no se detecta localmente |
| Equivalencia monetaria | APTO | 372 vectores compartidos + 3 000 casos aleatorios contra el Decimal del servidor; Rust ejecuta los mismos vectores |
| Snapshots / envoltura v2 | APTO CON CONDICIONES | Contrato, sello de integridad y totales exactos probados; falta el motor de venta (F02-B) |
| Almacenamiento protegido | APTO CON CONDICIONES | Cargas selladas: no se encuentran en BD, WAL ni respaldo; folios e identidades quedan en claro (no son secretos); clientes y costos siguen bloqueados |
| Catálogo (actualización atómica) | APTO | Etapas, activación atómica, rechazo conserva la versión anterior; laboratorio real 25/25 |
| Contratos de existencias | APTO CON CONDICIONES | Cupos por terminal y decisión pura probadas; el motor de stock es F02-B |
| Sincronización comercial preliminar | APTO CON CONDICIONES | Veredictos puros; no se usa `/sync/push` |
| Retiro de claves de confianza | NO APTO para producción | Diseño y referencia puros probados; no está en el runtime Rust ni hay autoridad de recuperación provisionada |
| Commerce PostgreSQL | APTO | 224 pasan, 0 fallan, 1 omitida (la de datos heredados, que solo corre en su laboratorio); equivale a 217 previas + 8 propias menos la omitida |
| Build web | APTO | `pnpm build:web` (apps/desktop) compila; solo avisos de tamaño de chunks |
| Inicio de F02-B (Windows) | APTO CON CONDICIONES | Condiciones en la sección 12 |
| Android | NO APTO | sin cambios; los contratos son neutrales a plataforma |

## 2. Identidad comercial

Se distinguen: identidad global del documento (`saleId`, uuid), identidad de operación (`opId`, la del journal), dispositivo, terminal, sucursal, operador, folio visible (`serie-número`) y secuencia del dispositivo (`seq`). El folio nunca es la única identidad.

Servidor: `pos_commercial_identity` (PK `empresa, tipo, id`; únicos `empresa, op_id` y `empresa, tipo, folio`), sin caducidad (la retención de 30 días de las claves de idempotencia genéricas no interviene). `registerIdentity` devuelve `NEW`, `DUPLICATE` (mismo contenido, incluso 400 días después), `IDENTITY_CONFLICT` (mismo id o misma operación con otro contenido; grave, no se sobrescribe) o `FOLIO_CONFLICT`. El hash es SHA-256 del JSON canónico (claves ordenadas, sin flotantes), idéntico en JS y Rust (vectores compartidos). Local: `commercial_identity` inmutable por triggers; un conflicto revierte también el folio.

## 3. ADR-05 implementado

Migración aditiva `20270128000000_pos_commercial_foundation`:
- `pos_receipt_series`: empresa, sucursal, terminal, `code` (único por empresa para siempre), generación, emisor `SERVER|DEVICE`, estado `ACTIVE|REVOKED|RETIRED`, contador `next_number`, tope `max_number`, época. Una sola serie activa por terminal y emisor.
- `pos_folio_lease`: rangos por serie con `EXCLUDE USING gist (series_id =, int8range &&)`; los rangos revocados siguen bloqueando sus números.
- `pos_receipt`: columnas nulas `series_id`, `folio_number`, `folio_text`, `source_receipt_id`; único parcial `(empresa, folio_text)` para originales (las reimpresiones no son documentos nuevos).
- `btree_gist` (extensión de confianza).

Formato: `CODIGO-00000128`, por ejemplo `CTR-C01-A-00000128`, validado con el contrato de F01-E. Renombrar sucursal o caja no cambia ningún folio; el código es el ancla.

Servicio `pos-folio-service.js`: `createSeries`, `allocateOnline` (un solo `UPDATE ... RETURNING`: una transacción revertida devuelve su número, sin huecos), `grantLease` (rangos disjuntos desde el mismo contador, bloqueo consultivo, contrato puro `canGrantLease` y la restricción como respaldo), `revokeSeries`, `registerIdentity`.

Tratamiento por tipo: ventas y reembolsos reciben folio de la serie de la terminal al generar su comprobante; los movimientos de caja usan el tipo `CASH_MOVEMENT` (F02-C); una reimpresión es un trabajo de impresión sobre el mismo comprobante y no consume folio (probado: el siguiente folio no salta).

## 4. Compatibilidad con el POS existente

Consumidores de `receiptNumber`/`orderNumber` revisados (servicio de órdenes, recuperación, documentos de comprobante, reembolsos). Ninguno cambia: el contador heredado `receipt_number` sigue generándose y coexiste. Una instalación sin serie vende exactamente igual (probado, `folio_text` nulo). La migración se probó sobre el esquema del commit anterior con tres comprobantes heredados (venta, reimpresión, reembolso): `scripts/test-pos-commercial-postgres.mjs` aplica el SQL real y verifica que los números no cambian, que ninguno recibe folio y que la deriva Prisma contra la base migrada es de 0 sentencias. Pendiente: aplicarla sobre bases reales (no se hizo, por restricción).

Límite conocido: el reembolso y la venta emiten folio, pero el payload del documento impreso aún muestra solo el número heredado; mostrar el folio en el ticket pertenece a F02-D (comprobantes).

## 5. Autoridad de emisión y restauración

Estrategia elegida: serie por terminal y generación + rangos arrendados con época de restauración + índices únicos centrales como red de seguridad.

| Escenario | Comportamiento |
|---|---|
| Varias cajas | series distintas, sin coordinación |
| Terminal online | emisión del servidor (contador atómico) |
| Terminal offline | emisión local desde su rango arrendado |
| Reinstalación / sustitución de dispositivo | dispositivo nuevo = serie nueva (generación + 1); la serie vieja se revoca, sus pendientes legítimos se aceptan con `acceptsLate` |
| Restauración de respaldo | la época sube; todo arrendamiento anterior queda muerto; emisión bloqueada (`LEASE_FROM_BEFORE_RESTORE`) hasta instalar un arrendamiento con época nueva, tomado de números nunca arrendados (queda un hueco explicable) |
| Cambio de empresa o sucursal | la serie pertenece a (empresa, sucursal, terminal); el servidor rechaza terminales ajenas |
| Revocación | la serie deja de emitir; el estado local no puede reactivarse |
| Clonación | límite reconocido: dos clones desconectados emitirían los mismos números; se detecta al sincronizar por los índices únicos (`FOLIO_CONFLICT`), no antes. Mitigación: la identidad de dispositivo es criptográfica y el servidor revoca la serie ante un conflicto |
| Futuro Edge | misma mecánica; el Edge sería otro emisor con su propia serie |

Un contador SQLite por sí solo no impide reutilizar folios tras restaurar una copia: lo impide el bloqueo por época, probado con un respaldo anterior a cuatro folios emitidos.

## 6. Emisión transaccional local

`folio_issue` usa `commit()` de F01-D: el folio, la identidad, la fila del journal y el outbox se confirman juntos o ninguno. Un reintento con el mismo `opId` devuelve el mismo folio. Probado: concurrencia en cuatro hilos (200 folios densos y únicos), disco lleno (`STORAGE_FULL`, folios = operaciones, sin huecos), operación fallida (no consume número), agotamiento (`LEASE_EXHAUSTED`), serie revocada, conflicto de identidad (revierte el folio). Los folios emitidos son inmutables por triggers. La operación de laboratorio usa el tipo `LAB` y `commerce.lab.folio`: no es una venta.

## 7. Equivalencia monetaria

`packages/local-identity/src/money.js` (BigInt) y `src-tauri/src/money.rs` (i128) implementan el algoritmo de `lineTotals` del servidor con enteros: precio a 2 decimales, cantidad a 3, tasa a 4, descuento exacto, impuesto incluido o excluido, redondeo mitad hacia arriba. Rechazan formatos inválidos, cantidad cero o negativa, descuento mayor a la línea y desbordes (tope 10^14 centavos). Vectores generados con el Decimal del servidor como oráculo (`vectors/money-vectors.json`, 372 casos). Las reglas de Commerce no se modificaron y Commerce no migra a Rust.

## 8. Snapshots y envoltura v2

`commerce-v2.js`: la envoltura v2 incluye tipo, ids, serie y generación, arrendamiento, folio, época, serie del grant y política, operador, `dependsOn`, referencia de catálogo (versión y digest del manifiesto), líneas con su snapshot (producto, nombre, SKU, moneda, precio, versión de precio, impuesto), totales exactos y sello de integridad (SHA-256 del JSON canónico). El servidor valida los totales con la misma aritmética y no recalcula con precios actuales. Un carrito editable no es una envoltura: solo `sealEnvelope` produce una venta inmutable, y cualquier alteración se detecta.

## 9. Actualización atómica del catálogo

Migración local 003 añade `catalog_stage*`. Con un catálogo COMPLETE activo, una actualización se descarga a etapas (incremental desde el cursor activo, o completa si el servidor lo exige); el catálogo activo no cambia hasta `activate_stage`, que fusiona la etapa y verifica el manifiesto (productos y variantes) en una sola transacción. Si no coincide, se revierte, se descarta la etapa, se fuerza una pasada completa y la versión anterior sigue sirviendo. Una descarga inicial incompleta sigue bloqueando. `projection_invalidate` (orden del servidor `invalidate: true`) bloquea el catálogo sin conservar la versión anterior. Revocación y vencimiento de la autorización siguen cortando las lecturas en `authorize`. Probado en Rust: corte y reinicio durante la descarga, actualización rechazada sin mezclar versiones, variante eliminada, invalidación; en el laboratorio real: eliminación de producto y de variante (N12 a N14).

Riesgo residual: mientras una actualización se rechaza por un borrado duro, la versión anterior (con el producto borrado) sigue vendiendo hasta la pasada completa siguiente; el servidor rechazaría esa línea en la sincronización (`SNAPSHOT_REJECTED`).

## 10. Contratos para F02-B

Existencias (`stock-contracts.js`): estados `GUARANTEED`, `INFORMATIVE`, `UNKNOWN`, `EXCEPTION_ALLOWED`, `BLOCKED`. Ausencia de información nunca es inventario ilimitado: solo `trackStock === false` explícito lo permite. Para productos controlados la política por defecto es `QUOTA_ONLY`: se vende dentro del cupo asignado a la terminal (asignación versionada y con vencimiento); la cifra descargada de la sucursal es informativa. Dos cajas desconectadas con cupo de 5 venden 10 en total, nunca más (probado). `ALLOW_NEGATIVE` permite exceder con marca de conciliación; `ONLINE_ONLY` exige conexión. No se promete consistencia global sin comunicación. El motor y el registro de movimientos son F02-B/C.

Unidades (`units-contract.js`): hoy solo `PZA` y enteros; KG, G, L y M están definidos con su escala pero deshabilitados. Impactos pendientes para Commerce Pro y Device Hub: cantidades fraccionarias en stock, devoluciones, impuestos y reportes; básculas y códigos con peso. No se migraron cantidades.

Retiro de confianza (`trust-recovery.js`): un recuperador independiente (clave fijada al aprovisionar, fuera de `instance_config`) es el único que puede retirar claves; las rotaciones normales las firma una clave ya confiable; versiones estrictamente secuenciales (anti-rollback), piso de serie de grant, nunca deja al dispositivo sin claves. Probado con Ed25519 real. **Bloqueo de producción:** no está conectado al runtime Rust ni existe la ceremonia de la clave de recuperación; hasta entonces una clave de firma comprometida exige revocar y reaprovisionar los equipos (pendientes conservados: la exportación supervisada sigue disponible). Entrega requerida: campo `recoveryKey` en el grant/confianza, verificación en `identity.rs`, persistencia de `trustVersion` en el almacén de identidad y pruebas en Rust.

## 11. Pruebas y mediciones

| Suite | Resultado |
|---|---|
| PostgreSQL ADR-05 sobre migración real (`scripts/test-pos-commercial-postgres.mjs`) | 8/8, deriva 0 |
| Rust (`cargo test`) | 30 pasan (folios, identidad, restauración, concurrencia, disco lleno, sellado, dinero, catálogo por etapas y las anteriores) |
| Laboratorio real POS (binario Windows, PG propio) | 25/25 (N12 a N14 actualizados a la semántica de etapas) |
| Local Identity | 29/29 |
| Offline | 139/139 |
| SDK | 103/103 |
| Commerce canónica (`scripts/test-commerce-current-schema.mjs`) | 225 pruebas: 224 pasan, 0 fallan, 1 omitida |
| Build web | compila |

Cobertura de la lista de la tarea: 1 y 20 a 23 en PostgreSQL; 2 a 4, 6 a 8, 11 a 15 en Rust; 5 en ambos; 9 y 10 en PostgreSQL y Rust; 16 en PostgreSQL; 17 y 18 en la migración y el POS en línea (reimpresión sin folio nuevo); 19 en PostgreSQL; 24 en JS y Rust; 25 en Rust; 26 en Rust y laboratorio; 27 en el laboratorio y las suites existentes. No hay prueba de “cierre abrupto” con proceso terminado a la fuerza para el folio (existe la de F01-D para el journal, y el folio comparte su transacción).

Mediciones en compilación release, Rust interno (no es tiempo de interfaz), `cargo test --release --test folio -- --ignored`:

| Productos | Descarga inicial | Etapa 2 % | Activación | SKU p50 | Parcial p50 | Folio + journal p50 / p95 | BD |
|---|---|---|---|---|---|---|---|
| 3 000 | 63 ms | 2 ms | 8 ms | 0,01 ms | 3,95 ms | 0,83 / 1,07 ms | 1,9 MiB |
| 10 000 | 251 ms | 6 ms | 24 ms | 0,04 ms | 0,96 ms | 0,81 / 1,04 ms | 3,3 MiB |
| 100 000 | 2 653 ms | 203 ms | 581 ms | 0,03 ms | 24,1 ms | 0,82 / 1,07 ms | 23,7 MiB |

No se midieron el arranque en frío de la aplicación ni la memoria en release (los números de F01-E son de depuración); la primera búsqueda en frío no está incluida.

## 12. Riesgos residuales, bloqueos y propuesta de F02-B

Bloqueos y riesgos: (1) retiro de confianza sin cablear (arriba); (2) no hay endpoint de arrendamiento firmado por el dispositivo ni pantalla para crear series (el servicio existe; el endpoint es la primera tarea de F02-B); (3) clonación solo detectable en la sincronización; (4) la migración aún no se aplicó en entornos del usuario, ni las dos de F01-C; (5) DPAPI entre cuentas sigue sin probarse; (6) Android NO APTO; (7) los cupos de existencias requieren un contrato del servidor que no existe; (8) cliente y costos siguen bloqueados; (9) no se ejecutó Playwright del ERP; (10) las fallas heredadas `notes-storage-gate` y `api-entrypoint` (Windows) no se reejecutaron en esta fase; Desktop, Calendario y Asistencia tampoco, porque F02-A no toca esos paquetes; (11) la primera ejecución canónica falló una prueba mía (esperaba un mensaje de error distinto al del trigger de inmutabilidad del esquema completo); se corrigió la aserción, no el comportamiento.

Propuesta F02-B (núcleo de venta local, sin pagos): endpoint `POST /offline-devices/sync/folio-lease` con prueba del dispositivo y alta de series desde Identidad; comando Rust `sale_create` que arma el carrito, valida cantidades enteras con el contrato de unidades, calcula con `money.rs`, aplica `decideLine`, sella la envoltura v2 y emite el folio en la misma transacción; tabla local de cupos; UI mínima de carrito con totales y búsqueda del catálogo; pruebas de equivalencia con el POS en línea y de cierre abrupto del proceso; todavía sin cobros, caja ni comprobantes impresos.

## 13. Archivos

PostgreSQL: `prisma/schema.prisma`, `prisma/migrations/20270128000000_pos_commercial_foundation/`, `apps/api/src/routes/pos/{pos-folio-service.js,pos-recovery-store.js}`, `__tests__/pos-commercial-postgres.test.js`, `scripts/test-pos-commercial-postgres.mjs`, `scripts/fixtures/pos-commercial-legacy-seed.sql`. Runtime: `src/{money.rs,commands.rs,lib.rs}`, `src/store/{folio.rs,projection.rs,migrations.rs,mod.rs,sql/003_commercial.sql}`, `tests/{folio.rs,store.rs}`, `scripts/real-lab.mjs`. Paquete: `packages/local-identity/src/{money,commerce-v2,stock-contracts,units-contract,trust-recovery,index}.js`, `vectors/*`, pruebas `money.test.js` y `f02a-contracts.test.js`. Documentos: este informe y el anexo 26 del plan maestro.
