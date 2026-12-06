# F01-D: runtime nativo confiable, almacenamiento protegido y base transaccional local

Fecha de cierre: 2026-12-05. SHA inicial (cierre F01-C): `1fe387e7e`. Commits F01-D: `43c254817`, `12565b55e`, `a7c27a5ce`; SHA final en el commit de este informe.
Referencias: plan maestro, F01-A, F01-B, F01-C (defectos y ADR-04 conservados).

## 1. Dictámenes

| Área | Dictamen | Base |
|---|---|---|
| Protección de claves de firma | APTO CON CONDICIONES | política fail-closed implementada y probada (4/4); falta la clave real de producción y decidir qué hacer con una clave que ya esté en `instance_config` |
| Identidad local | APTO | 14/14 + laboratorio nativo |
| Runtime nativo | APTO CON CONDICIONES | 19/19 en el binario real de Windows; solo Windows |
| Almacenamiento SQLite | APTO CON CONDICIONES | ver sección 4: cifrado por campo, no por página |
| Protección de datos | APTO CON CONDICIONES | catálogo descargado en claro dentro de SQLite; protegido solo por DPAPI de la cuenta |
| Transacciones locales | APTO | atómicas, idempotentes, probadas con cierre abrupto |
| Journal | APTO | inmutable (triggers), cadena de hash, carga cifrada |
| Outbox | APTO | máquina de estados probada con respuesta perdida y kill en vuelo |
| Sincronización | APTO CON CONDICIONES | servidor de referencia aislado; no es el CRUD real ni hay endpoints de venta |
| Migraciones | APTO CON CONDICIONES | versionadas e inmutables, nunca reconstruyen; migración interrumpida con operaciones pendientes cubierta por la prueba, falta un caso de falta de espacio real en migración |
| Backups y recuperación | APTO CON CONDICIONES | restaurar sube la época, conserva el archivo reemplazado y exige conciliación; restauración en otro dispositivo no implementada |
| Seguridad | APTO CON CONDICIONES | ver sección 9 |
| Windows | APTO CON CONDICIONES | falta la prueba DPAPI entre cuentas (requiere sesión elevada) |
| Android | NO APTO (bloqueado, diagnosticado) | ver sección 8 |
| Rendimiento | APTO | sección 7 |
| Compatibilidad con POS | APTO CON CONDICIONES | el dominio sintético demuestra el patrón; sin ADR-05 no hay folios |
| Inicio de F01-E | APTO CON CONDICIONES | propuesta en sección 11 |
| Preparación de F02 | APTO CON CONDICIONES | requiere ADR-05 y el cierre de Android |

## 2. Clave de firma offline (P0)

Auditoría: la clave privada se generaba y guardaba en `instance_config` (clave `KEYS_CONFIG`) sin mecanismo de secreto del host. Política aplicada en `apps/api/src/services/offline-device-service.js`:

- Producción: `RUNLY_OFFLINE_SIGNING_KEY` (PKCS8 base64) desde el almacén de secretos del host. Sin ella, emitir concesiones falla cerrado (`KEY_NOT_CONFIGURED`); el resto del ERP sigue arrancando y operando.
- Laboratorio: solo con `RUNLY_OFFLINE_ALLOW_DB_KEY=true`.
- Clave heredada en la base: queda solo para verificar (su mitad pública sigue confiable hasta el `exp` de las concesiones ya emitidas). Al configurar la clave de entorno, la heredada la endosa una vez (los dispositivos la aceptan en su siguiente renovación) y su mitad privada se borra en la misma escritura.
- Rotación entorno a entorno: `RUNLY_OFFLINE_SIGNING_KEY_RETIRING`, nunca se almacena.
- Identificadores de clave (`kid`) y versiones conservados; la clave privada no se registra en logs ni se expone por API.
- Clave potencialmente expuesta: cualquier instancia que haya corrido con el almacenamiento anterior debe tratar su clave heredada como expuesta. Procedimiento: configurar la clave de entorno (endoso y borrado automáticos), esperar a que venzan o renovar las concesiones emitidas con la clave heredada, y revocar los dispositivos que no renueven. No se generaron claves reales en esta sesión.
- No se verificó contra una instancia real; la prueba PostgreSQL (`offline-device-postgres.test.js`, cambio de 2 líneas) no se ejecutó en esta pasada de cierre porque requiere una base desechable propia.

## 3. Arquitectura

| Capa | Responsabilidad |
|---|---|
| Rust (`apps/local-runtime/src-tauri`) | identidad, bóveda DPAPI, PIN y bloqueo, autorización por capacidad, store SQLite, journal, outbox, sincronización, respaldo, migraciones |
| SQLite (WAL, `synchronous=FULL`, empaquetado) | datos descargados, journal, outbox, conflictos, cursores |
| JS compartido (`packages/local-identity`) | formato y verificación de concesiones; los vectores de `tests/vectors.json` garantizan que Rust y JS decidan igual |
| UI (`apps/local-runtime/ui`) | shell ligera: dispositivo, operador, empresa, conexión, última sincronización, pendientes, errores, expiración. No es autoridad |

Cada comando nativo valida identidad, sesión de operador, alcance y parámetros. El origen remoto actual no puede invocar ningún comando nuevo y el plugin SQL genérico no está presente (comprobado en el laboratorio, paso 16). No existe API genérica de comandos, SQL, archivos ni shell.

Datos separados: metadatos del runtime (`runtime_meta`), identidad (archivos sellados), descargados reconstruibles (`catalog_item`, `sync_cursor`), autoritativos (`journal`, inmutable), entrega (`outbox`), conflictos (`conflict`).

## 4. Almacenamiento y cifrado (afirmación acotada)

- Motor: SQLite empaquetado vía `rusqlite` 0.32 en WAL. Se descartó SQLCipher: añade una dependencia de compilación C/OpenSSL en Windows y Android y exige otro modelo de licencias y de clave; el riesgo que cubre se acepta de forma explícita abajo.
- Cifrado real: las cargas de operaciones se sellan con AES-256-GCM (claves derivadas de un secreto maestro guardado en la bóveda DPAPI). El laboratorio (paso 9) comprueba que esas cargas no aparecen ni en `store.db` ni en el WAL, y que los archivos de identidad están sellados.
- NO cifrado: el archivo SQLite no tiene cifrado de página (`pageEncryption: false`). Las columnas del catálogo (SKU, nombre, precio, código de barras) son legibles porque se buscan por índice. Los metadatos del journal (actor, tipo, fechas) son legibles.
- Integridad: cadena de hash con MAC por fila; el informe de integridad detecta manipulación, huérfanos y pares journal/outbox rotos.
- WAL: la durabilidad se mantiene con `synchronous=FULL`; los respaldos hacen punto de control antes de copiar.

## 5. Transacciones, journal y outbox

Un solo `COMMIT` cubre el cambio de negocio, la fila del journal y la fila del outbox; la clave `op_id` es única y estable en reintentos. Estados: `PENDING`, `IN_FLIGHT`, `ACKNOWLEDGED`, `RETRYABLE`, `CONFLICT`, `RECONCILIATION_REQUIRED` (`LOCAL_COMMITTED` es la existencia de la fila del journal). Un cierre con la operación `IN_FLIGHT` la devuelve a `RETRYABLE` y se entrega exactamente una vez. El dominio de referencia es un recibo simulado (`sim_receipt`: sin dinero, stock ni folio) marcado como simulación de desarrollo.

La deduplicación comercial futura necesita identificadores permanentes en el servidor; la retención genérica de 30 días de claves de idempotencia no basta (ADR-05).

La cola pendiente de F01-C se importa al journal sin pérdida (prueba `f01c_pending_queue_moves_into_the_journal_without_loss`).

## 6. Sincronización, migraciones y respaldos

- Sincronización: cursor y datos se confirman en la misma transacción; descarga inicial por páginas, incremental con tombstones; reenvío tras respuesta perdida se contesta `DUPLICATE` y se reconoce una sola vez. Servidores de referencia en `apps/local-runtime/scripts/ref-servers.mjs` (loopback, sin base de datos, sin Docker).
- Migraciones: `store/migrations.rs`, versionadas, con comprobación de que una migración aplicada no cambió; nunca descartan ni reconstruyen una base con operaciones sin confirmar. No hay rollback de esquema.
- Respaldos: copia consistente con punto de control, sin la identidad del dispositivo. Restaurar sube `restoreEpoch`, conserva el archivo reemplazado y deja `RECONCILE=RESTORED_BACKUP`. Una operación creada tras restaurar que reutilice una secuencia revertida es rechazada por el remoto (`SEQ_REUSED`, paso 13b), lo que justifica ADR-05 para los folios. No se implementa restauración en otro dispositivo.
- Revocación: elimina el acceso y los datos descargados, conserva el trabajo pendiente y permite entregarlo (intención de sincronización) sin permitir crear operaciones nuevas (paso 15/15b).

## 7. Mediciones (Windows, release para el banco, debug para el laboratorio)

Banco Rust (`cargo test --release --test store -- --ignored --nocapture bench`):

| n | importación | incr. 500 | exacta (SKU) | código de barras | prefijo | contiene | página | reapertura | tamaño |
|---|---|---|---|---|---|---|---|---|---|
| 3 000 | 14 ms | 7 ms | 0.01 ms | 0.07 ms | 1.8 ms | 1.4 ms | 0.13 ms | 1 ms | 0.6 MiB |
| 10 000 | 43 ms | 20 ms | 0.01 ms | 0.10 ms | 5.8 ms | 3.9 ms | 0.16 ms | 5 ms | 1.9 MiB |
| 50 000 | 261 ms | 77 ms | 0.01 ms | 1.8 ms | 6.9 ms | 32.5 ms | 0.12 ms | 19 ms | 9.8 MiB |
| 100 000 | 550 ms | 217 ms | 0.01 ms | 2.4 ms | 13.6 ms | 68.9 ms | 0.19 ms | 38 ms | 19.5 MiB |

Binario real a través de IPC (laboratorio): 3 000 ítems: descarga inicial 1.15 s, búsqueda exacta 6.8 ms, parcial 9.8 ms. 50 000 ítems: descarga inicial 1.9 s (en aquella pasada), exacta 5.2 ms, parcial 82.8 ms. Arranque en frío 0.7 s. Memoria del proceso tras cargar: 38 MB, contra unos 49 MB del lector web de F01-C con 50 000 registros (las condiciones no son idénticas: aquí es el conjunto de trabajo de todo el proceso, allá la memoria del lector). No se midió 100 000 ítems en el binario real.

Objetivo propuesto con estas medidas: búsqueda de mostrador < 100 ms con 50 000 ítems (cumplido, la "contiene" es el peor caso), arranque en frío < 2 s.

## 8. Android

Verificado: el entorno tiene SDK, NDK r27c y los cuatro targets Rust de Android; `cargo check --lib --target aarch64-linux-android` compila el crate completo (SQLite, `ring`, store) en 60 s.

No verificado ni implementado: Android Keystore, enlace y empaquetado APK, ejecución en emulador o dispositivo, persistencia y reinicio. `cargo check` no demuestra funcionamiento. Hoy `vault.rs` no implementa Android y el runtime se niega a guardar nada (falla cerrado, sin archivos en claro). Bloqueo: falta la integración Keystore (clave AES no exportable por JNI/plugin), el proyecto Gradle de Tauri Android y un emulador con `adb`, que no están en el PATH. Ruta: (1) plugin Kotlin con `KeyGenParameterSpec` AES-GCM no exportable, StrongBox si existe, con `allowBackup=false` y excluir los archivos del runtime de la copia automática; (2) implementar `vault.rs` para Android sobre ese plugin; (3) `tauri android init` y compilar; (4) correr las mismas pruebas del laboratorio sobre emulador. Detalles a decidir: invalidación de clave al cambiar el bloqueo del dispositivo (debe fallar cerrado y exigir reaprovisionamiento), reinstalación (las claves de Keystore no sobreviven; los datos sellados quedan inservibles, correcto).

## 9. Seguridad

Cubierto por pruebas: comandos remotos rechazados, sesión de operador requerida, capacidades por operador (el cajero no puede respaldar), PIN y bloqueo, archivos sellados e intercambio detectado, base manipulada detectada, reenvío idempotente, restauración antigua marcada, `SEQ_REUSED`, cierre abrupto, disco lleno y base bloqueada como errores limpios, escritores concurrentes sin corromper la cadena, bóveda que falla cerrada sin clave maestra.

No cubierto: acceso cruzado entre aplicaciones y empresas con más de una aplicación empaquetada (solo existe una), entradas de gran tamaño con límites explícitos, falsificación de estados desde un proceso local del mismo usuario. Riesgo residual: software malicioso bajo la misma cuenta de Windows puede usar DPAPI igual que el runtime; un administrador del equipo también. No se declara protección contra un dispositivo comprometido.

Copia entre cuentas de Windows: la prueba está escrita (`scripts/dpapi-cross-account.ps1`, `examples/dpapi_probe.rs`) pero NO se ejecutó: exige una consola elevada para crear una cuenta temporal. Pendiente de ejecutar por el propietario.

Simulación de periodos largos: la expiración y el reloj se prueban con reloj controlado en las suites existentes; no se hizo una prueba de 30 días en esta pasada y una simulación no sustituye 30 días reales ni es certificación comercial.

## 10. Regresiones

| Suite | Resultado |
|---|---|
| Local Identity | 14/14 |
| Offline | 139/139 |
| SDK | 99/99 |
| API política de clave | 4/4 |
| Rust (store 9 + 1 ignorada de banco, runtime 5, vectores 3) | 17/17 |
| Laboratorio nativo (3 000 y 50 000 ítems) | 19/19, ambas ejecuciones |
| Commerce, PostgreSQL real, UI, Desktop, Calendario, Asistencia | no ejecutadas en esta pasada: F01-D no modifica reglas comerciales, folios ni stock ledger ni dependencias compartidas de esas suites |
| Fallas preexistentes de manifiestos Docker | no reverificadas |

## 11. Propuesta para F01-E y preparación de F02

F01-E (integración y contratos, sin nueva auditoría): (a) cerrar Android según la sección 8; (b) contrato del SDK local `local.open(app)`, `local.query(resource, filter, page)`, `local.execute(opType, payload, opId)`, `local.sync.status()`, `local.sync.run()`, siempre mediado por comandos nativos con alcance por aplicación; (c) manifiesto de aplicación empaquetada ya existente en `packages/local-identity/src/apps.js` con las capacidades `pos.*`, `inventory.*`, `attendance.*`; (d) ADR-05 de folios con reserva de rangos por dispositivo y época de restauración; (e) mover las reglas comerciales (precio, impuestos, redondeo) a un paquete puro compartido entre servidor, runtime y futuro Edge, en lugar de reimplementarlas en Rust; (f) ejecutar la prueba DPAPI entre cuentas.

Reutilizable de POS: catálogo y búsqueda, componentes de UI de `@runly/ui`. Requiere adaptación: todo cobro, folio, stock y fiscalización, que hoy solo existen en el servidor.

## 12. Riesgos y límites

Sin cifrado de página; catálogo legible en disco; cobertura Windows únicamente; Android sin implementar; DPAPI entre cuentas sin ejecutar; sin certificación de 30 días reales; ADR-05 pendiente; servidor de referencia no productivo; no se ejecutó la migración de F01-C ni la prueba PostgreSQL en una base propia.

## 13. Archivos

Runtime: `apps/local-runtime/src-tauri/src/{store/*,runtime.rs,commands.rs,lib.rs,vault.rs}`, `store/sql/001_foundation.sql`, `tests/{store,runtime,vectors}.rs`, `examples/dpapi_probe.rs`, `scripts/{native-lab,ref-servers,dpapi-cross-account}`, `ui/*`. API: `offline-device-service.js` y pruebas. Instalación: `.env.example`, `infra/installer/README.md`. Documentación: este informe y el anexo del plan maestro.
