# F01-E: SDK local, integración real de Catálogo y preparación de POS

Fecha de cierre: 2026-12-05. SHA inicial (cierre F01-D): `71be8f303`. Commits F01-E: `e9dab008b`, migración-checksum, `47cd64e97`, `a0ca95214`, `450ba94f9`, `afdb5c0ed` y el commit de este informe (SHA final en el historial).
Referencias: plan maestro, F01-A, F01-B, F01-C, F01-D. Defectos y decisiones (ADR-04, ADR-05, ADR-08) conservados.

## 1. Dictámenes

| Área | Dictamen | Base |
|---|---|---|
| Offline Core (web, F01-A/B) | APTO CON CONDICIONES | 139/139 sin cambios; sigue siendo solo web |
| Local SDK | APTO CON CONDICIONES | contratos y adaptadores nativo/remoto probados con puentes simulados (4 pruebas); ninguna pantalla React de POS lo consume aún; adaptador web-offline solo detectado, no implementado |
| Runtime nativo | APTO CON CONDICIONES | 18/18 Rust, laboratorio F01-D 19/19 y laboratorio real 25/25; solo Windows |
| Catálogo local | APTO | descarga real, verificada contra el servidor, arranque en frío sin instancia, incrementales, eliminaciones; condiciones en sección 4 |
| Sincronización real | APTO CON CONDICIONES | la dirección Catálogo (servidor a terminal) es real; el envío de operaciones sigue siendo el servicio de referencia (no hay endpoint de venta, por diseño) |
| Protección de datos | APTO CON CONDICIONES | clasificación y bloqueo por clase implementados; catálogo legible en disco (decisión explícita) |
| Seguridad | APTO CON CONDICIONES | sección 8 |
| Windows | APTO CON CONDICIONES | falta la prueba DPAPI entre cuentas (requiere elevación) |
| Android | NO APTO | sin cambios funcionales; diagnóstico actualizado en sección 10 |
| Compatibilidad RME3 | APTO CON CONDICIONES | contrato validado con prueba; no existe cargador ni aprobación firmada de producción |
| Commerce PostgreSQL | APTO | 217/217 (`scripts/test-commerce-current-schema.mjs`) |
| ADR-05 | APTO CON CONDICIONES | contrato y funciones puras probadas; sin tablas ni migraciones (por instrucción) |
| Preparación de POS | APTO CON CONDICIONES | estructura nativa lista; ninguna venta, pago ni comprobante |
| Inicio de F02 (Windows) | APTO CON CONDICIONES | condiciones en sección 12 |

## 2. Matriz: implementado, probado, solo diseñado

| Capacidad | Implementado | Prueba ejecutada | Solo diseñado |
|---|---|---|---|
| Endpoint real de proyección de Catálogo por dispositivo | sí | laboratorio real S1-S7 | |
| Autenticación del dispositivo por prueba de posesión (sin sesión de usuario) | sí | S5, S6 | |
| Almacén local con proyección versionada, estado y manifiesto | sí | Rust + N4-N5, N10-N16 | |
| Bloqueo de lecturas con descarga incompleta | sí | N4, N12 | |
| Detección de eliminaciones duras (producto y variante) | sí | N12-N14 | |
| Compilación POS (`runly.pos`) sin operaciones simuladas | sí | N2, N3 | |
| Local SDK (detección, cliente, adaptadores, errores) | sí | 4 pruebas | consumo desde React |
| Registro por recurso y nivel (ONLINE_ONLY/OFFLINE_READ/OFFLINE_WRITE/LOCAL_AUTONOMOUS) | sí | 6 pruebas | enlace con el registro web |
| Clasificación de datos y bloqueo por clase | sí | pruebas | cifrado de campos buscable (clientes) |
| Contratos de folios, snapshot, envoltura comercial | sí (funciones puras) | pruebas | tablas, endpoint, restricciones en base |
| Contrato RME3 con clasificación y versión de runtime | sí | prueba | cargador, aprobación firmada |
| Pantalla de dispositivos offline en Identidad | sí | lint; manifiestos 14/14 | prueba en navegador |
| Aprovisionar desde el ERP con código de emparejamiento | no | | sí (F02-A o F01 posterior) |
| Android | no | compilación del crate | sí |
| Prueba DPAPI entre cuentas | script escrito | no ejecutada | |
| Venta, pago, folio productivo, Edge | no | | sí (F02) |

## 3. Arquitectura entregada

- **API** (`apps/api`): `GET /offline-devices/sync/catalog` (`createOfflineDeviceSyncRouter`), montado sin sesión de usuario. El dispositivo firma `runly.sync/v1|instancia|dispositivo|marca|sha256(ruta+consulta)` con su clave. El servicio (`offline-catalog-projection-service.js`) exige dispositivo ACTIVO, capacidad de catálogo (`pos.catalog.read`) y sucursal asignada, y entrega solo la sucursal y la empresa del propio dispositivo. Reutiliza el DTO de venta (`catalog-sellables-service.js`, nuevo `project()`), por lo que precio, impuesto heredado, moneda y disponibilidad por sucursal son los mismos que ve la caja en línea.
- **Proyección**: una fila por unidad vendible (producto simple, o cada variante de un producto variable). Campos: id, producto, variante, SKU, código de barras, nombre, etiqueta de variante, categoría, precio decimal y en unidad menor, moneda, versión de precio, impuesto (tasa e inclusión), activo, requiere preparación. Excluidos de forma comprobada (S2): descripción, precio de comparación, peso, existencias, atributos, imágenes, costos. Las existencias no se descargan: su autoridad es central.
- **Cursor**: por producto, con la versión (el máximo entre producto, variantes, disponibilidad por sucursal, configuración POS, categoría y ajustes de POS) y el id. Las páginas entregan todas las filas de un producto juntas, y el terminal reemplaza ese producto completo en una sola transacción junto con el cursor.
- **Manifiesto**: la última página incluye cantidad y sha256 de los ids de producto, y de los ids de variante. Una eliminación dura no cambia ninguna versión, por eso solo el manifiesto la delata.
- **Runtime** (`apps/local-runtime/src-tauri`): migración 002 (columnas de proyección, `catalog_product_seen`, `projection_state`), `store/projection.rs`, `sync_run` con `real: true`. Estados: DOWNLOADING, COMPLETE, INCOMPLETE; las lecturas del catálogo se rechazan (`PROJECTION_INCOMPLETE`) salvo en COMPLETE. Un pase es "completo" (descarta lo no confirmado) hasta que se verifica, incluso si se reanuda tras un corte. Un manifiesto distinto deja INCOMPLETE, borra el cursor y fuerza un pase completo nuevo.
- **Una aplicación por binario**: `RUNLY_LR_APP_ID=runly.pos` fija el app id (bóveda y datos propios) y la compilación POS rechaza cualquier operación simulada (`PREPARATION_ONLY`). El prototipo conserva su comportamiento.
- **Shell** (`apps/local-runtime/ui`): en POS muestra aviso de entorno de preparación, estado del catálogo (completo con fecha y cantidad, o NO UTILIZABLE), articulos con variante, moneda e INACTIVO. Sin botón de venta.
- **Local SDK** (`packages/sdk/src/local-runtime.js`): `detectEnvironment` (native-app solo en el shell local confiable; el host remoto con Tauri no cuenta), `createLocalClient`, adaptadores nativo y remoto, `LocalSdkError` con códigos estables, lista cerrada `COMMANDS`, `execute()` que falla explícitamente (`NOT_AVAILABLE_OFFLINE`) porque aún no hay operaciones ejecutables. El SDK no puede elegir un modo para eludir al runtime, que revalida identidad, sesión, capacidad y parámetros en cada comando.
- **Contratos compartidos** (`packages/local-identity`): `data-classification.js`, `resource-registry.js`, `commerce-contracts.js`, `rme3-offline.js` ampliado.
- **Administración**: pantalla `/identity/devices` (listar, estado, vigencia, operadores, última renovación, revocar con `ConfirmDialog`). El aprovisionamiento se inicia en el equipo (posee la clave); no existe todavía un código de emparejamiento desde el ERP, y no hay borrado remoto (revocar conserva el trabajo pendiente).

## 4. Catálogo real: evidencia

Laboratorio `apps/local-runtime/scripts/real-lab.mjs` con `apps/api/scripts/offline-real-backend.mjs`: PostgreSQL desechable propio (contenedor etiquetado, loopback, tmpfs, esquema Prisma actual) con los servicios y routers reales de dispositivos y de proyección; solo la sesión de usuario está sustituida. Datos sintéticos. No se tocó ninguna base real, puerto 4010/5173 ni servidor ajeno.

Resultado: 25/25 comprobaciones (7 del servidor, 16 nativas, 2 de tiempo simulado):

- Servidor: prueba de dispositivo aceptada; carga mínima; alcance por sucursal (un producto oculto en A está inactivo allí y activo en B); producto deshabilitado entregado como inactivo; rechazos (consulta alterada, prueba vencida, id de otro dispositivo, dispositivo desconocido, sin sucursal, sin capacidad, cursor inválido: 401/401/401/401/409/403/400); dispositivo revocado 410; manifiesto igual a la base.
- Terminal: aprovisionamiento real (un operador sin `pos.terminal.use` no entra en la concesión); descarga interrumpida a mitad deja DOWNLOADING y lecturas bloqueadas, reanuda desde el cursor y verifica; filas locales = filas del servidor; precio, versión de precio, tasa, inclusión y moneda iguales al servidor en 10 productos; código de barras de producto y de variante; arranque en frío con la instancia caída (SKU, PIN, búsqueda); incremental de 4 productos (precio, desactivación, ocultar en sucursal, alta); producto eliminado y variante eliminada detectados y retirados; cambio de tasa de empresa re-entregado; revocado en servidor, la siguiente descarga da HTTP 410.
- Decisiones: una consulta exacta de un código inactivo devuelve la fila con `active:false` (la caja puede decir "inactivo"); la búsqueda de texto lo omite.
- No incluido en la proyección: unidad de medida (el esquema de Catálogo no la tiene) y existencias.

## 5. Clasificación y protección de datos

| Clase | Protección exigida | Estado |
|---|---|---|
| PUBLIC / INTERNAL | ninguna adicional; legible en el archivo local, protegido por la cuenta del sistema | catálogo (INTERNAL): legible en `store.db`, comprobado en N9 |
| COMMERCIAL_CONFIDENTIAL | campos sellados; nunca columna buscable | costos y márgenes no se descargan |
| PERSONAL | campos sellados e índice buscable separado | no implementado: clientes siguen fuera (`NOT_IMPLEMENTED`) |
| FINANCIAL | carga sellada del journal | implementado (F01-D) |
| CREDENTIAL / CRYPTO_MATERIAL | solo bóveda, nunca SQLite, logs ni respaldos | implementado; N9 confirma que PIN, contraseña y token no aparecen en archivos de identidad |
| PAYMENT_CARD | nunca | rechazado por contrato (`canStore`, RME3) |

`resolveAccess` falla cerrado ante recurso desconocido o solo diseñado, runtime no implementado (Android), clase sin protección disponible, aplicación no permitida, nivel insuficiente o capacidad ausente en la concesión. Decisión sobre SQLCipher: no se adopta; no hay dato de la clase PERSONAL ni COMMERCIAL_CONFIDENTIAL almacenado en columnas legibles, y los recursos de esas clases están bloqueados hasta contar con campos sellados e índices separados. Si se quisiera almacenar clientes antes de eso, la salida es cifrado de página y no un campo en claro.

## 6. Contratos para F02

- **Identidad de venta**: `saleId` uuid v7 permanente, distinto del folio y del `opId`.
- **Folio (ADR-05)**: el servidor concede arrendamientos de rangos `[from,to]` por empresa, sucursal, terminal, serie y época; la serie es única por sucursal y los rangos no se traslapan (`canGrantLease`). El terminal consume en orden (`nextFolio`). Al restaurar un respaldo sube `restoreEpoch`; un arrendamiento de época anterior queda muerto y no emite hasta obtener uno nuevo en línea, de modo que el folio no se reutiliza. Series heredadas: la numeración en línea actual continúa con su serie propia sin renumerar. Reinstalación o reemplazo: el equipo nuevo obtiene un arrendamiento nuevo, nunca hereda el anterior. Terminal revocada: sus rangos no usados se retiran, los usados se concilian. Cambio de empresa: arrendamientos distintos por empresa.
- **Snapshot**: referencia del catálogo usado (`projectionVersion`, `outletId`, `manifestDigest`, `completedAt`, expuesta por `projection_status`) y, por línea, precio, versión de precio, tasa, inclusión, moneda, SKU y nombre. Una venta histórica no se recalcula con el catálogo vigente.
- **Envoltura y veredictos**: `validateEnvelope`; veredictos `ACKED`, `DUPLICATE`, `FOLIO_CONFLICT`, `SEQ_REUSED`, `LEASE_INVALID`, `SNAPSHOT_REJECTED`, `DEVICE_REVOKED`, `RECONCILE` y la acción de la terminal por cada uno (`terminalAction`). La deduplicación debe apoyarse en restricciones de unicidad permanentes (`sale_id`, `company+outlet+series+folio`), no en la retención de 30 días de las claves de idempotencia.

## 7. Reglas comerciales: puente

Reglas a conservar en F02 (hoy en `apps/api/src/routes/pos/*` y `catalog-sellables-service.js`): importes decimales y redondeo, impuestos incluidos o no, descuentos, cantidades y variantes, sesiones y caja, pagos, existencias, devoluciones, comprobantes y auditoría. Alternativas evaluadas: (a) núcleo único en un paquete JS compartido con el servidor y ejecutado en el terminal en un motor embebido; (b) contrato declarativo; (c) implementaciones equivalentes (servidor JS, runtime Rust) comprobadas con vectores comunes. Recomendación: (c) con vectores, porque el runtime ya usa ese patrón con éxito (`vectors.json`, `decisions_match_js`), evita incrustar un intérprete y no mueve Commerce a Rust. Alcance de F02-B: el cálculo de líneas, impuestos y redondeo con vectores generados por el servidor actual; el resto de las reglas se queda en servidor y se concilia. React nunca es la autoridad del importe. No se creó el motor ni se tocó ninguna operación financiera.

## 8. Seguridad

- **Clave de firma**: reverificada. Sin `RUNLY_OFFLINE_SIGNING_KEY` no se emiten concesiones (4/4) y el resto del ERP no cae; ningún `console` imprime clave; `trust()` y el listado solo devuelven mitades públicas; con la clave de entorno no queda material de firma en la base. Una instancia que usó antes el almacenamiento en `instance_config` conserva esa clave privada en cualquier respaldo de base hasta que se configure la clave de entorno (se borra y se endosa en la misma escritura): tratarla como expuesta.
- **Límite real, no resuelto en código**: la raíz de confianza fijada en el dispositivo solo se extiende con endosos y nunca se retira. Si la clave heredada se considera comprometida, un atacante con esa clave puede firmar concesiones que el equipo aceptaría. Procedimiento: (1) configurar la clave de entorno; (2) revocar todos los dispositivos aprovisionados con la instancia anterior; (3) reaprovisionarlos (nueva raíz fijada); (4) un equipo desconectado queda acotado por el `exp` de su última concesión (máximo 30 días, 7 por defecto) más la gracia de lectura; no hay forma de alcanzarlo antes. Mejora recomendada para F01-posterior: declaración de retiro de clave firmada por otra clave de confianza.
- **Pruebas adversariales de esta fase**: sección 4 (servidor) y T1/T2 (reloj). Cubiertas antes (F01-C/F01-D) y no repetidas: cambio de archivos sellados, manipulación de migraciones, base bloqueada, disco lleno, escritores concurrentes, restauración antigua, revocación conservando trabajo pendiente, bloqueo de PIN, comandos remotos rechazados.
- **No probado**: copia entre cuentas de Windows (sin elevación); copia a otro equipo (no se ejecutó; con la misma cuenta DPAPI el clon abre los datos y se delata solo al renovar: `staleSerial`); acceso cruzado entre empresas con dos empresas en el laboratorio (la empresa sale de la fila del dispositivo, no de la consulta); acceso cruzado entre aplicaciones más allá de la prueba de `resolveAccess` y de un app id por binario.
- **Reloj**: adelantado, expira antes y es seguro; atrasado, bloqueado por la marca de agua (F01-C, vectores).

## 9. Simulación temporal

Con reloj del binario y del servidor desplazados (depuración): concesión de 7 días: legible a +6 y +8 días (gracia), rechazada a +12 (`EXPIRED`); reconexión a +12 con ambos relojes movidos renueva y reanuda lecturas y descarga. Concesión de 30 días: +29, +31 (gracia) y +35 (vencida); reconexión y renovación a +35. Es una simulación, no 30 días naturales, y no certifica nada. La validación de operador cada 7 días (ADR-08) no afectó las lecturas en esta compilación porque no hay operaciones; su efecto sobre escrituras queda para F02. Operaciones pendientes durante expiración: cubierto por F01-D (nativo, pasos 15/15b); no hay operaciones en la compilación POS de preparación.

## 10. Android

Estado sin cambios: NO APTO, falla cerrado (`RUNTIME_NOT_IMPLEMENTED` en el registro, bóveda no implementada en Rust). Hechos verificados: SDK Android 35/36, NDK r27c, build-tools 34-36, `adb.exe` en `platform-tools` (no está en el PATH), AVDs `Medium_Phone` y `Runly_Regression` (API 36), targets Rust de Android instalados, el crate compila para `aarch64-linux-android`. Falta, en orden: (1) `crate-type` con `cdylib` y `#[tauri::mobile_entry_point]`; (2) `tauri android init` y el proyecto Gradle; (3) plugin Kotlin con clave AES no exportable en Android Keystore (StrongBox si existe, `allowBackup=false`, archivos fuera de la copia automática); (4) `vault.rs` sobre ese plugin; (5) `adb` y emulador con las mismas pruebas del laboratorio. Se separa como sesión especializada y no bloquea F02 en Windows porque `resolveAccess` y las clases de datos ya son por runtime. No se compiló ni se publicó ningún APK.

## 11. Rendimiento integrado

Binario de laboratorio en compilación debug (no release), catálogo real con 1,1 filas por producto, UI de referencia con medición hasta el pintado. Motor Rust en release (banco de F01-D): 100 000 registros, búsqueda "contiene" 69 ms, exacta 0,01 ms.

| Productos | Descarga inicial | Búsqueda UI (exacta, código, nombre) p50 | IPC parcial | Memoria del proceso | Datos locales | Arranque en frío |
|---|---|---|---|---|---|---|
| 3 000 | 3,1 s | 5,7 / 5,6 / 5,2 ms | 8 ms | 39 MB | 7,1 MiB | 0,69 s |
| 10 000 | 1,8 s | 5,5 / 5,3 / 5,5 ms | 23 ms | 39 MB | 12,6 MiB | 0,71 s |
| 50 000 | 13 s | 5,3-5,6 ms | 109-126 ms | 39 MB | 50,3 MiB | 0,68-0,72 s |
| 100 000 | 35 s | 3-4 ms | 232 ms | 39 MB | 93,4 MiB | 0,94 s |

Observaciones: la primera búsqueda tras arrancar es lenta (hasta 370 ms con 10 000 productos en esta compilación) y baja a 4-6 ms; la búsqueda parcial por subcadena crece con el catálogo (escaneo) y es la candidata a optimizar con un índice de SKU sin distinción de mayúsculas o con FTS; la descarga inicial es lineal (≈0,35 ms por producto en debug). El tiempo hasta el pintado (4-6 ms) incluye IPC y DOM; el motor aislado es mucho menor. Una compilación release del binario completo no se midió. Los números de 3 000 productos de descarga (3,1 s) y de 10 000 (1,8 s) difieren por el calentamiento de la base y del contenedor, no por escala.

## 12. Condiciones de entrada a F02 (Windows)

| # | Criterio | Estado |
|---|---|---|
| 1-4 | Identidad local, runtime protegido, persistencia, journal y outbox | cumplido (F01-C/D) |
| 5 | Contratos del SDK funcionales | cumplido en contrato y pruebas; falta consumirlos en pantallas |
| 6-7 | Catálogo real disponible y arranque en frío con recursos reales | cumplido (sección 4) |
| 8 | Sincronización incremental verificada | cumplido |
| 9 | Política de protección de datos | cumplido con límites (sección 5) |
| 10-11 | Contratos de folios y de sincronización comercial | cumplido como contrato |
| 12 | Equivalencia de reglas financieras | estrategia definida, vectores por generar en F02-B |
| 13 | Commerce sin regresiones | 217/217 |
| 14 | Migraciones en entorno aislado | cumplido: ambas migraciones de F01-C aplican sobre el esquema previo y no dejan deriva respecto al esquema actual |

Condiciones que F02 debe resolver primero: (a) endpoint y tablas de ADR-05 antes de cualquier venta (F02-A); (b) ejecutar la prueba DPAPI entre cuentas con una consola elevada; (c) decidir cómo se aprovisiona una terminal sin que el administrador teclee su contraseña en el equipo (código de emparejamiento); (d) retiro de claves de confianza si se desea acotar una clave comprometida sin reaprovisionar.

## 13. Regresiones

| Suite | Resultado |
|---|---|
| Commerce canónica (PostgreSQL, esquema completo) | 217/217 |
| Identidad y sincronización sobre PostgreSQL real (`scripts/test-sync-postgres.mjs`) | 25/25 |
| Rust (store 10 + 1 de banco ignorada, runtime 5, vectores 3) | 18/18 |
| Laboratorio nativo F01-D (prototipo) | 19/19 |
| Laboratorio real F01-E (POS) | 25/25 con 1 000 productos; también con 3 000, 10 000, 50 000 y 100 000 y con validez de 30 días |
| Local Identity | 20/20 |
| Offline | 139/139 |
| SDK | 103/103 |
| UI | 202/202 |
| Política de clave de firma | 4/4 |
| Desktop (todos los `*.test.js`) | 1541 pasan, 0 fallan (4 omitidas) |
| Calendario / Asistencia / kiosco | 123 / 21 / 18, todas pasan |
| Manifiestos oficiales | 14/14 |
| Instalador | 115/116: falla `notes-storage-gate` (orden de migraciones en `setup-external.mjs`), anterior a esta fase y ajena a ella |
| Docker (`scripts/tests`) | 82/83. Se corrigió una falla real: la imagen web no copiaba `packages/local-identity/package.json` (introducido por F01-C). Persiste `api-entrypoint`, que falla en Windows por una ruta `/app` del shell de Git, ajena a esta fase |

No se ejecutaron: Playwright de navegador del ERP ni la compilación completa del web (`pnpm build:web`) para la pantalla nueva (solo lint y carga de manifiestos).

## 14. Riesgos residuales y bloqueos

- Android sin implementar; prueba DPAPI entre cuentas sin ejecutar; clon de datos con la misma cuenta de Windows posible y detectado solo al renovar.
- Raíz de confianza fijada: una clave comprometida exige reaprovisionar.
- Catálogo legible en disco; el nivel de protección para clientes y costos depende de una función aún no construida.
- Sin unidad de medida en la proyección (no existe en el esquema).
- La descarga inicial de catálogos grandes es lenta en debug y no está medida en release; la búsqueda por subcadena crece con N.
- Manifiesto de productos y variantes cuesta una lectura de ids en cada pase; aceptable hasta cientos de miles.
- La pantalla de dispositivos no se probó en navegador y requiere sincronizar el módulo de Identidad tras desplegar.
- El servicio de referencia para el envío de operaciones no es productivo.
- Migraciones de F01-C: validadas en base propia, siguen sin aplicarse en los entornos del usuario.

## 15. Propuesta de F02

Subdivisión ajustada a los contratos:

- **F02-A**: identidad comercial, series y arrendamientos de folios (tablas, restricciones únicas y de no traslape, endpoint de arrendamiento, época de restauración), snapshot de catálogo en el terminal, código de emparejamiento de terminales.
- **F02-B**: núcleo de venta local sobre `commit()` del store (carrito, líneas con snapshot, impuestos y redondeo con vectores del servidor); sin pagos.
- **F02-C**: sesiones de caja, pagos en efectivo y movimientos; terminales y pagos con tarjeta quedan en línea (no se almacena PAN).
- **F02-D**: comprobantes, reimpresión auditada y recuperación supervisada.
- **F02-E**: endpoint de importación comercial con unicidad permanente, conciliación, conflictos y rechazos; devolución a la terminal de los veredictos.
- **F02-F**: pruebas integrales, reloj de 30 días reales en una primera caja Windows.

Independientes de F02 y pueden avanzar en paralelo: Device Hub (impresoras y lectores), reportes y plantillas de ticket, el índice de búsqueda sin distinción de mayúsculas, el retiro de claves de confianza y Android. F01-E no inicia ninguna de estas entregas.

## 16. Archivos

API: `routes/offline-devices.js`, `services/offline-catalog-projection-service.js`, `routes/catalog/catalog-sellables-service.js` (`project`), `index.js` (montaje), `manifests/official/core-modules.js` (navegación), `scripts/offline-real-backend.mjs`. Runtime: `src/{runtime,commands}.rs`, `src/store/{projection.rs,migrations.rs,catalog.rs,sync.rs,mod.rs,sql/002_projection.sql}`, `tests/store.rs`, `ui/*`, `scripts/real-lab.mjs`. Paquetes: `packages/local-identity/src/{data-classification,resource-registry,commerce-contracts,rme3-offline,index}.js` y pruebas, `packages/sdk/src/{local-runtime.js,domains/offline-devices.js,index.js}`. Escritorio: `modules/runly.identity/screens/DevicesScreen.jsx`, `app/ModuleOutlet.jsx`. Infraestructura: `infra/docker/web.Dockerfile`, `.gitignore` (directorio de compilación POS).
