# Runly POS F02-B: motor de venta local, carrito, cupos de existencias y espacio de trabajo POS

Fecha: 2026-12-05. SHA inicial: `5d3b4f8e4` (cierre de F02-A; HEAD del repositorio al empezar `4c74bab08` con trabajo ajeno de Home). Commits propios de F02-B: `4f9cac0e2`, `944835527` y los siguientes de esta fase (ver `git log --grep "F02-B"`). Sin push, sin despliegue, sin tocar bases reales ni VPS. Una venta preparada NO es una venta cobrada: no existe cobro, comprobante, folio emitido, caja ni consumo de stock en esta entrega.

## 1. Dictámenes

| Área | Dictamen | Fundamento |
|---|---|---|
| Motor de venta local | APTO CON CONDICIONES | Carrito, líneas, cantidades, descuentos, suspensión, cancelación y preparación en Rust; 9 pruebas SQLite y laboratorio 56/56 (debug). Falta el cobro (F02-C) |
| Carrito persistente | APTO | Sellado, sobrevive a cierre abrupto (proceso terminado) y reinicio; idempotente por operación; aislado por empresa y terminal |
| Búsqueda | APTO CON CONDICIONES | Nombre, SKU, código; exacto primero; debounce; medida en debug, ver sección 11 |
| Escaneo HID | APTO CON CONDICIONES | Probado con eventos de teclado reales (Playwright); no con lectores físicos |
| Variantes | APTO | Variantes como filas vendibles con su SKU/código/precio |
| Equivalencia monetaria | APTO | Líneas del carrito (Rust) = money.js = Decimal del servidor sobre filas reales del catálogo (M1) |
| Impuestos | APTO | Incluido y excluido, tasa de la empresa; un cambio de tasa se detecta y obliga a revisión |
| Descuentos | APTO CON CONDICIONES | Límite 10 % por operador con `pos.discount.apply`; mayor requiere PIN de otro supervisor. El límite es constante local (no viene del grant) |
| Series y arrendamientos | APTO | Endpoint firmado por el dispositivo, idempotente por `requestId`, sin traslape, una sola autoridad por terminal; PostgreSQL real y laboratorio |
| Administración de terminales | APTO CON CONDICIONES | Panel en Identidad > Dispositivos (series y cupos); compila, sin prueba en navegador |
| Asignación de existencias | APTO | Cupo carve-out del saldo de la sucursal; las ventas en línea y los ajustes no pueden tocarlo; PostgreSQL real con concurrencia |
| Reservas locales | APTO | Por carrito, atómicas con la edición; liberadas al cancelar; retención de suspendidos 12 h |
| Concurrencia | APTO | 6 hilos SQLite por la última unidad (1 gana); 3 carritos en UI por 2 unidades; 2 terminales por el mismo stock en PostgreSQL |
| Actualización de catálogo | APTO | Etapas de F02-A; carritos abiertos marcan cambios y exigen revisión |
| Seguridad | APTO CON CONDICIONES | Ver sección 9 |
| Interfaz POS | APTO CON CONDICIONES | Funcional y probada con teclado; sin captura visual ni revisión de accesibilidad automatizada; tema oscuro por `prefers-color-scheme` sin verificar visualmente |
| Windows | APTO CON CONDICIONES | Todo lo anterior en debug sobre el binario real; release medido solo a nivel de motor |
| Android | NO APTO | Sin cambios |
| Commerce PostgreSQL | APTO | 229 pasan, 0 fallan, 1 omitida (datos heredados, solo en su laboratorio) |
| Build web | APTO | `pnpm build:web` compila |
| Inicio de F02-C | APTO CON CONDICIONES | Sección 12 |

## 2. Arquitectura

- **Servidor** (aditivo, migración `20270129000000_pos_terminal_allocations`): `pos_terminal_stock_quota` (+ eventos con `request_id` único) y `request_id` en arrendamientos. `pos-quota-service.js` es la autoridad: asignar (bloqueo por artículo con la misma llave que el ledger), devolver (solo con atestación explícita y nunca bajo lo consumido), cierre por pérdida (las unidades pendientes quedan consumidas; exige ajuste de inventario posterior) y registro de consumo (lo llamará F02-E). `committedQuota` se aplica en `move`, `checkOrder` y en el DTO de vendibles: lo asignado a una terminal ya no es de la sucursal.
- **Dispositivo** (`/offline-devices/sync/folio-lease` POST y `/offline-devices/sync/stock-quotas` GET): prueba de posesión de la clave, sin sesión de usuario. `sync_run` real descarga catálogo, cupos y, si queda menos de 100 folios, solicita arrendamiento con un `requestId` persistido hasta recibir la respuesta.
- **Runtime** (migración local 004): `cart` (cuerpo sellado AES-GCM; solo ids, estado y versión en claro), `cart_reserve` (unidades por artículo, sin importes), `cart_op` (idempotencia), `stock_quota`. `store/cart.rs` concentra las reglas; `pos.rs` autoriza cada acción con las capacidades del grant; `pos_cart` es un único comando con conjunto cerrado de acciones (create, add, setQty, discount, suspend, resume, cancel, accept, prepare, prepared, get, list, quotas, folio). No existe acción para editar precios o impuestos.
- **UI** (`ui/pos.js`): solo muestra lo que Rust devolvió y envía intenciones.

## 3. Carrito, estados y reglas

Estados: DRAFT, SUSPENDED, READY_FOR_PAYMENT, CANCELLED (no existe PAID). Editar solo en DRAFT y por su dueño; suspender conserva la reserva 12 h (`cart_expire_holds`; al reanudar, si las unidades ya no están, el carrito se marca `RESERVATION_LOST` y exige revisión). Reanudar un carrito suspendido puede hacerlo cualquier operador de la terminal (cambio de turno); la toma queda registrada en el historial del carrito. Un borrador ajeno no se edita; cancelar el de otro requiere `device.recover`. Reintentar `create` con el mismo `opId` devuelve el mismo carrito.

## 4. Existencias

`trackStock` viaja en la proyección (servidor y local). Decisión local: `false` explícito vende; `null` (desconocido) bloquea (`STOCK_UNKNOWN`); `true` exige cupo vigente de esa terminal y libre tras restar el consumo conocido y las reservas de otros carritos (`NO_VALID_QUOTA`, `QUOTA_EXCEEDED`). Un cupo vencido o retirado por el servidor bloquea nuevas reservas. La política `ALLOW_NEGATIVE` y los cupos por variante distintos del artículo no se implementaron (solo contrato). El stock descargado no se muestra como disponibilidad garantizada: la UI no muestra existencias de la sucursal.

Recuperación: devolver exige atestar que la terminal conciliada no usó las unidades; para equipo perdido, robado o dañado existe el cierre con baja, que deja las unidades pendientes fuera de la sucursal hasta registrar el ajuste. Un cupo vencido no devuelve nada automáticamente.

## 5. Cambios de catálogo con carrito abierto

`cart_get`/`prepare` comparan cada línea con el catálogo activo y marcan PRICE_CHANGED, TAX_CHANGED, CURRENCY_CHANGED, STOCK_POLICY_CHANGED, INACTIVE, REMOVED o CATALOG_INVALIDATED. Los importes revisados no se mueven solos; mientras haya marcas no se puede editar ni preparar. `accept` (acción explícita) toma precio/impuesto actuales, elimina líneas inactivas o inexistentes (un producto bloqueado no se conserva por haberse agregado antes) y recalcula. Un catálogo invalidado o incompleto deja el carrito en DRAFT con la marca y bloquea todo. F02-C debe volver a verificar al cobrar.

## 6. Preparar para cobro

`prepare` recalcula (nunca confía en lo almacenado), exige que el total mostrado coincida (`TOTAL_MISMATCH`), vuelve a reservar y congela el snapshot `runly.prepared-sale/v1` (carrito, versión, empresa, sucursal, terminal, operador, moneda, líneas con importes exactos, descuentos y autorizaciones, referencia de catálogo con su digest, reservas) con su SHA-256. `prepared(cartId, hash)` solo devuelve el snapshot íntegro y vigente (`PREPARED_CHANGED` si cambió). Tocar el carrito lo reabre y mata el hash. Verificado: no hay operación en el journal, ni outbox, ni folio emitido, ni recibo/orden/identidad en el servidor (F4).

## 7. Interfaz y atajos

Panel único (buscador/escáner + resultados | carrito con totales), modo oscuro por preferencia del sistema, navegación por teclado, foco devuelto al escáner. Atajos: F2 buscar, F4 suspender, F8 preparar cobro, Esc limpiar, Enter agrega por código exacto o deja resultados, flechas en la lista. Texto fijo: el cobro, los comprobantes y los folios no están disponibles. El descuento usa una fila de entrada propia (sin diálogos nativos). No se probó con lectores físicos, pantalla táctil real ni lector de pantalla. No hay capturas visuales en esta entrega.

## 8. Series y administración

Servicio y endpoints de F02-A más: arrendamiento idempotente, `listSeries` (sin material criptográfico), revocación, panel en Identidad. Revocar una serie mantiene bloqueados sus números. La renovación es automática por dispositivo al bajar de 100 folios.

## 9. Seguridad y protección de datos

Sellado: el cuerpo del carrito (precios, totales, descuentos) no se encuentra en `store.db` ni en su WAL (G1); sí quedan en claro los ids y las cantidades reservadas por artículo (necesarias para sumar reservas). Catálogo legible por decisión previa. Clientes y costos siguen bloqueados. Revocación: ahora `sync_run` aplica la revocación inmediatamente ante HTTP 410 de una petición con prueba del dispositivo (antes solo al renovar), borrando catálogo y cupos y cerrando la sesión; los carritos y el journal se conservan, pero **no están incluidos en la exportación supervisada de pendientes** (que solo exporta el journal): un carrito preparado no cobrado de un equipo revocado no se recupera con las herramientas actuales (riesgo menor: no hay dinero asociado). Restauración de respaldo: los carritos creados después de la copia se pierden (nunca hubo cobro); los arrendamientos anteriores quedan inutilizables hasta uno nuevo (X1, X2). Clonación completa sin conexión: sin cambio respecto a F02-A (se detecta al sincronizar). Aprobaciones de supervisor: PIN con el mismo bloqueo que el inicio de sesión.

Retiro de claves comprometidas: `apply_trust_update` en Rust (identity.rs) reproduce los 10 vectores de referencia JS; recuperación independiente (clave pública fijada en el `Trust`), versiones secuenciales, piso de serie. **No está cableado** al flujo de renovación ni existe el relevo en el servidor, ni la ceremonia de custodia de la clave de recuperación (decisión operativa pendiente). Bloqueo de producción: hasta entonces, una clave de firma comprometida exige revocar y reaprovisionar. No se rotaron ni generaron claves reales.

## 10. Pruebas

| Suite | Resultado |
|---|---|
| Laboratorio POS integrado (binario real, PostgreSQL propio, teclado real) | 56/56 + medición a 1 000 y a 10 000 productos (debug). El laboratorio a 100 000 no terminó en un tiempo razonable (la siembra del backend domina) y se detuvo: 100 000 solo está medido a nivel de motor Rust en release. El laboratorio usa el esquema ligero de Prisma (sin triggers del ledger); los invariantes con triggers se prueban en la suite canónica |
| Rust | 9 de carrito + 12 de folios/identidad/catálogo + 10 store + 5 + 3 + 1 de confianza |
| PostgreSQL ADR-05 + cupos sobre migraciones reales (F02-A y F02-B) | 13/13, deriva 0 |
| Local Identity / Offline / SDK | 29 / 139 / 103 |
| Commerce canónica (`scripts/test-commerce-current-schema.mjs`) | 230 pruebas: 229 pasan, 0 fallan, 1 omitida. La primera corrida falló 5 pruebas mías: el esquema completo exige que el stock entre por el ledger (trigger `commerce_stock_requires_ledger`); se corrigió el fixture, no el trigger |
| Build web (apps/desktop) | compila |

Cobertura de la lista de la tarea: 1 a 8 (N1 a N5, P1 a P4, Q1 a Q3); 9 a 14 (S1 a S5); 15 a 17 (D1 a D8); 18 (M1); 19 a 21 (R1, R2, K4); 22 (K5 y SQLite); 23 (PostgreSQL Q1); 24 (PostgreSQL: venta en línea contra cupo); 25 y 26 (K7, K6); 27 (C5); 28 y 29 (C1 a C3); 30 y 31 (R1); 32 (X1, X2); 33 (E1); 34 (E3); 35 (F2, F3); 36 (F1); 37 (F4); 38 (aislamiento en Rust y PostgreSQL); 39 (R2, D4 a D5); 40 (R1). La prueba 30 (cierre abrupto durante una reserva) se cubre con terminación del proceso entre operaciones y con la atomicidad de la transacción SQLite, no con un corte a mitad de instrucción. La prueba 24 se cubre en PostgreSQL con la venta en línea sobre el saldo restante y el rechazo del ajuste manual dentro del cupo.

## 11. Mediciones

Motor Rust en release (`cargo test --release --test cart -- --ignored`, mediana, 60 líneas en el carrito):

| Productos | Agregar línea | Cambiar cantidad | Leer carrito | Preparar | Suspender + reanudar |
|---|---|---|---|---|---|
| 3 000 | 1,01 ms | 1,21 ms | 1,08 ms | 2,69 ms | 3,08 ms |
| 10 000 | 0,81 ms | 1,13 ms | 1,01 ms | 2,10 ms | 2,87 ms |
| 50 000 | 1,16 ms | 1,79 ms | 1,44 ms | 2,99 ms | 3,52 ms |
| 100 000 | 0,76 ms | 0,94 ms | 0,89 ms | 1,91 ms | 2,54 ms |

El motor no depende del tamaño del catálogo (índices). Folio + journal 0,8 ms y búsqueda por SKU 0,03 ms, de F02-A.

Interfaz e IPC: solo en compilación **debug**, porque el binario release exige HTTPS (decisión de seguridad que no se relajó para el laboratorio) y el laboratorio usa HTTP de loopback. 

| Productos (debug) | Escaneo teclado → carrito (mediana / máx.) | Agregar vía IPC | Búsqueda vía IPC | Preparar 40 líneas | Memoria | BD | Arranque en frío |
|---|---|---|---|---|---|---|---|
| 1 000 | 49 / 62 ms | 9,6 ms | 7,2 ms | 12,9 ms | 42 MB | 1,4 MiB | 540 ms |
| 10 000 | 48 / 83 ms | 16,9 ms | 23,1 ms | 35 ms | 40 MB | 12,8 MiB | 657 ms |

Antes de diferir la búsqueda 110 ms (cada carácter del escáner lanzaba una consulta), la mediana a 10 000 era de 256 ms; se corrigió. Son tiempos del extremo a extremo con Playwright (incluyen la escritura de teclas) en debug.
No se midió el arranque en frío ni la memoria en release.

## 12. Riesgos, bloqueos y propuesta de F02-C

Riesgos: revocación no recupera carritos; el límite de descuento no es configurable; panel de administración sin prueba en navegador ni selector de productos (acepta ids); sin captura visual ni lectores físicos; cupos solo por unidad entera; `ALLOW_NEGATIVE` y promociones/listas de precio/paquetes no existen en el backend y no se simularon; clonación sin conexión solo se detecta al sincronizar; retiro de claves sin cablear; migraciones F01-C, F02-A y F02-B sin aplicar en entornos del usuario; `notes-storage-gate` y `api-entrypoint` no reevaluados; Android NO APTO.

Propuesta F02-C: sesión de caja (apertura/cierre con fondo y conteo) y pagos en efectivo sobre `cart_prepared`; en una sola transacción SQLite: verificar el hash, revalidar catálogo y cupo, convertir reserva en consumo (el cupo local descuenta lo vendido), emitir el folio (`folio_issue`) y registrar la identidad permanente, el movimiento de efectivo y la operación en el journal/outbox sellados; comprobante local y reimpresión auditada sin folio nuevo; reglas de redondeo de efectivo; tarjeta fuera de línea no permitida (sin PAN). Antes: decidir la custodia de la clave de recuperación y cablear la exportación de carritos a la recuperación supervisada.

## 13. Archivos

Servidor: `prisma/schema.prisma`, `prisma/migrations/20270129000000_pos_terminal_allocations/`, `apps/api/src/routes/pos/{pos-quota-service,pos-commercial-routes,pos-folio-service,pos-routes}.js`, `routes/offline-devices.js`, `routes/catalog/{catalog-commerce-stock,catalog-sellables-service}.js`, `services/{offline-catalog-projection-service,offline-device-service}.js`, pruebas `pos-quota-postgres.test.js`, `scripts/test-pos-commercial-postgres.mjs`, `apps/api/scripts/offline-real-backend.mjs`. Runtime: `src/{pos,money,identity,runtime,commands,lib}.rs`, `src/store/{cart,folio,projection,catalog,migrations,mod}.rs`, `src/store/sql/004_cart.sql`, `build.rs`, `permissions/local-identity.toml`, `tests/{cart,trust,store}.rs`, `ui/{index.html,app.js,pos.js}`, `scripts/pos-lab.mjs`. Paquetes: `packages/local-identity/src/{apps.js,vectors/*}`, `packages/sdk/src/{index.js,domains/pos-commercial.js}`. Escritorio: `modules/runly.identity/screens/{DevicesScreen,TerminalAuthorityPanel}.jsx`.
