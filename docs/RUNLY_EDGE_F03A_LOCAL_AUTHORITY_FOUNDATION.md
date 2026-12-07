# Runly Edge F03-A: base de Edge, autoridad local y comunicación LAN segura

Fecha: 2026-12-07. Alcance: F03-A completo según el encargo. F03-B no se inició.

- SHA inicial: `45b812fc7`.
- SHA final: ver la sección 1 (último commit propio de este documento).
- Sin push, despliegue, publicación de paquetes, imágenes ni instaladores.
- Sin claves reales, bases reales ni migraciones aplicadas en bases compartidas.

Cada capacidad se clasifica así:

| Etiqueta | Significado |
|---|---|
| **IMPLEMENTADO Y PROBADO** | Código y evidencia ejecutada en esta entrega. |
| **IMPLEMENTADO** | Código con pruebas unitarias, sin laboratorio integrado. |
| **DISEÑADO** | Contrato escrito y, cuando aplica, verificado con pruebas de contrato, sin servicio. |
| **PENDIENTE** | No hecho. Se dice qué falta. |

## 1. Commits propios

Se mezclaron commits ajenos (Home/MirAI); no se tocaron sus archivos.

| SHA | Contenido |
|---|---|
| `316d2c1f2` | P0 SQLite (RUSTSEC-2026-0459 / CVE-2026-119375): rusqlite 0.43, SQLite incluida 3.54+. |
| `31d7a2589` | P0 retirada de claves comprometidas (`runly.trust-update/v2`) en el paquete de identidad, la instancia y el runtime. |
| `5b30cacea` | Reproducibilidad de migraciones (LF) y detección de migraciones parciales. |
| `10a8aaef0` | Servicio Edge: identidad, PKI local, matriz de autoridad, aprovisionamiento acotado, catálogo, administración, CLI y verificador. |
| `ead08e675` | F8 intermitente. |
| `5b13fb7fb` | Vínculo Edge en la terminal (huella fijada), indicadores, laboratorio integrado `edge-lab`. |
| `317c638f4` | Desinstalación tras cierre forzado (mejora; ver 3.5). |
| (último) | Este documento, anexo 33 del plan maestro y runbook. |

## 2. ADR-F03A-01: arquitectura de Edge

### Contexto

Lo que ya existe:

- **Instancia central.** Node/Hono con Prisma sobre PostgreSQL, servido por Supabase.
- **Motor comercial.** Proyección de catálogo, series y arrendamientos ADR-05, bandeja de consolidación F02-E y devoluciones F02-E2.
- **Identidad de dispositivos.** F01/F02: concesiones firmadas, endosos y, desde esta entrega, retirada de claves.
- **Terminal.** Runtime Rust/Tauri con SQLite WAL sellado, como terminal autónoma.
- **Instalador.** Docker con Supabase completo.

### Alternativas

| Criterio | A. ERP local con perfil de sucursal | **B. Backend y PostgreSQL existentes en perfil Edge reducido** | C. Servicio Edge especializado (p. ej. Rust + SQLite) que reutiliza contratos | D. Una caja promovida a servidor |
|---|---|---|---|---|
| Reutilización de código | Total | Alta: mismos servicios y rutas de dispositivos, sincronización y catálogo; punto de entrada propio | Contratos sí, reglas comerciales no | Runtime de terminal |
| Consistencia comercial | Igual que la central | Igual que la central (mismo código) | Tercera implementación de las reglas | Reglas de terminal, no de autoridad |
| Memoria en reposo (medida o estimada) | Varios GB (pila Supabase: GoTrue, Kong, Realtime, Storage, PostgREST) | Medido: Edge 191 MB RSS + PostgreSQL 151 MB | Menor | Menor |
| CPU en reposo | Varios servicios | Medido: 0 % Edge, 0.03 % PostgreSQL | Mínima | Mínima |
| Almacenamiento | Imágenes de varios GB | Base de 28 MB con 300 productos; datos Edge 2 KB | Pequeño | Pequeño |
| Instalación | Instalador Docker existente, pesado | Node + PostgreSQL (servicio nativo o contenedor) | Binario nuevo | Ya instalado |
| Actualizaciones | Las del ERP | Las de la API: mismas migraciones | Ciclo propio | Ciclo del POS |
| Seguridad | Superficie completa del ERP en la LAN | Superficie mínima: solo rutas de dispositivos, catálogo y administración | Nueva superficie | Mezcla de caja y autoridad |
| Windows / Linux | Docker en ambos | Ambos (Node y PostgreSQL nativos) | Ambos | Solo Windows |
| Docker | Obligatorio | Opcional (el laboratorio usa PostgreSQL en contenedor) | No | No |
| Sin internet | Sí | Sí (probado) | Sí | Sí |
| Recuperación | La del ERP | Respaldo PostgreSQL + custodia de la clave raíz | Por construir | Ligada a una caja |
| Mantenimiento futuro | Alto | Bajo: un solo motor comercial | Alto (dos motores divergentes) | Alto |

### Decisión

**B: perfil Edge reducido del backend existente.**

- `apps/api/scripts/edge.mjs` arranca un proceso Hono que monta solo los routers de dispositivos y de sincronización:
  - `createOfflineDevicesRouter`
  - `createOfflineDeviceSyncRouter`
  - `createOfflineDeviceService`
  - la proyección de catálogo de F02
  
  Usa la misma base de datos de Prisma, en PostgreSQL 18 sin servicios Supabase.
- Las terminales hablan con el Edge el mismo protocolo que con la instancia central. El runtime Rust sigue siendo solo terminal.
- No hay una tercera implementación de reglas comerciales.

Se descartó lo siguiente:

- **A**, por peso y superficie: expone el ERP completo en la LAN.
- **C**, por duplicar el motor comercial, prohibido por el encargo.
- **D**, porque convierte una caja en autoridad sobre un SQLite de un solo escritor. Además sería solo Windows y no tendría administración.

### Consecuencias

- El Edge necesita PostgreSQL.
- La memoria medida (unos 340 MB entre Edge y PostgreSQL) cabe en un mini-PC de 4 GB. Es una observación de laboratorio, no una garantía.
- Las operaciones comerciales compartidas (F03-B) se implementarán sobre los mismos servicios.

## 3. Bloqueos compartidos de seguridad

### 3.1 SQLite (P0): IMPLEMENTADO Y PROBADO

| | |
|---|---|
| Cambio | `rusqlite` 0.32 → 0.43, `libsqlite3-sys` 0.30.1 → 0.40.0. La SQLite incluida pasa de 3.46 a 3.54+. |
| Prueba de versión | `bundled_sqlite_has_the_wal_page_size_fix` comprueba que la SQLite enlazada es ≥ 3.54.0 y coincide con `sqlite_version()`. |
| Visibilidad | `app_info` y el informe de diagnóstico muestran la versión. |
| Pruebas Rust | 82/82. |
| Actualización real | `install-lab` instala rc.1 (SQLite antigua) con caja abierta y ventas pendientes, actualiza a la compilación 0.9.0-rc.2 y conserva el almacén (sección 10). |

### 3.2 Retirada de claves comprometidas (P0): IMPLEMENTADO Y PROBADO

**Formato.** `runly.trust-update/v2`. El mensaje firmado incluye:

- instancia
- versión de confianza
- acción
- claves retiradas
- claves añadidas
- serie mínima de concesión
- `keepKids`

**Separación de autoridades.**

- La clave operativa firma concesiones.
- La autoridad de recuperación (`RUNLY_OFFLINE_RECOVERY_PUBLIC_KEY` en la instancia; clave raíz en el Edge) es la única que puede retirar.
- Una rotación (ROTATE) la firma una clave vigente o la de recuperación, y no puede retirar ni conservar claves.

**Cascada.**

- Cada clave registra quién la endosó.
- Retirar una clave retira las que ella endosó, salvo las que la recuperación conserve explícitamente (`keepKids`, firmado).

**Historial.**

- Las claves retiradas se guardan aparte (`retired`).
- Nunca verifican concesiones, endosos ni acuses nuevos.
- Solo sirven para verificar acuses históricos (`verify_ack_historical`).

**Versiones monótonas.**

| Situación | Resultado |
|---|---|
| Versión retrocedida | ROLLBACK |
| Hueco de versiones | VERSION_GAP: la terminal se detiene en el hueco. |
| Firma falsa | Se ignora. |
| Serie de concesión por debajo del mínimo | `BELOW_TRUST_FLOOR` |

**Instancia.**

- Publica el prefijo secuencial válido más largo de `instance_config.offline_trust_updates`.
- Entrega el estado completo para la primera fijación.
- Se niega a firmar con una clave retirada (`KEY_RETIRED`).

**Terminal.** Aplica las actualizaciones en orden antes de verificar la concesión y audita cada paso.

**Pruebas.**

| Suite | Resultado |
|---|---|
| Vectores compartidos JS/Rust | 16 |
| Rust total | 82/82 (incluye retirada, puesta al día con hueco y acuse de una clave retirada) |
| JS de identidad y política | 42/42 |

**Herramienta.** `scripts/offline-trust.mjs` (`lab-keypair`, `kid`, `sign`). Solo con claves de laboratorio.

### 3.3 Modelo de custodia

**Recuperación de la instancia.** La clave privada de recuperación nunca está en el servidor; el servidor solo tiene la pública. Se usa fuera de línea con `scripts/offline-trust.mjs` y el resultado se publica en `offline_trust_updates`.

**Edge.**

- `edge.mjs init` escribe la clave raíz en un archivo de custodia que debe estar fuera del directorio de datos (si no, `CUSTODY_INSIDE_DATA`) y nunca lo sobrescribe (si existe, `CUSTODY_EXISTS`).
- El directorio de datos contiene la identidad firmada, la clave operativa y la clave de la CA, con permisos 0600.

**Riesgo abierto.** En Windows esas claves quedan protegidas solo por la ACL del usuario, sin DPAPI ni TPM. Se resuelve en F03-D.

**En esta entrega** no se generaron ni rotaron claves reales.

### 3.4 Migraciones: IMPLEMENTADO Y PROBADO

**Fin de línea.**

- `.gitattributes`: `*.sql text eol=lf`.
- Las 20 migraciones con CRLF solo existían en copias de trabajo con `core.autocrlf`. Todos los blobs confirmados ya eran LF.
- No se reescribió historia ni sumas de verificación.

**`scripts/check-migrations.mjs`.**

- Falla si una copia de trabajo difiere de los bytes confirmados: 324 coinciden.
- Reporta las migraciones no transaccionales (6) y las de varias sentencias sin `BEGIN` (240).

**Migraciones parciales.**

- Prisma no envuelve en transacción las migraciones de PostgreSQL.
- La guardia de compatibilidad del POS bloquea con 503 si `_prisma_migrations` tiene una fila fallida sin resolver (`finished_at` y `rolled_back_at` nulos), aunque el objeto centinela exista.
- `verify-pos-migrations-upgrade`: 9/9 en stacks desechables (M4 lo comprueba).

### 3.5 Correcciones Windows (sección 8 del encargo): IMPLEMENTADO Y PROBADO

**F8 intermitente.**

- Causa: el alta del producto por IPC es asíncrona. F8, pulsado antes de que se renderizara el botón "Preparar", se ignoraba sin aviso.
- Corrección: F8 espera el alta en curso y, si no se puede cobrar, lo dice.
- Prueba: `till-lab` C0 escribe el código, pulsa Enter y F8 sin pausa y exige el panel de cobro con las 3 unidades.

**Desinstalación tras cierre forzado.**

- Causa: la comprobación de "aplicación en uso" de Tauri usa Restart Manager.
- Tras un `taskkill /F` el proceso moribundo provoca ERROR_MORE_DATA, RmShutdown falla y, en modo silencioso, el desinstalador aborta sin mensaje.
- Corrección: `NSIS_HOOK_PREUNINSTALL` espera hasta 5 s mientras el proceso siga listado o el ejecutable esté bloqueado. Un proceso que sigue ahí después es real y lo resuelve la comprobación de Tauri.
- Prueba: `install-lab` I8, 3 ciclos por corrida de instalar, abrir, `taskkill /F /T` y una única desinstalación silenciosa; se exige que el programa se retire y el almacén se conserve.
- **Resultado: 16 de 18 ciclos en 6 corridas.**
  - 5 corridas 3/3, unos 0.52 s por desinstalación.
  - Una corrida 1/3, sin diagnóstico por ciclo, con causa no identificada.
  - Una compilación recién hecha seguida de la corrida no reprodujo el fallo, así que la hipótesis del análisis antivirus no quedó confirmada.
- **Dictamen: mejora, no cierre.** El runbook mantiene "repetir la desinstalación" si aborta.

## 4. Identidad y modos de Edge: IMPLEMENTADO (modo permanente), DISEÑADO (híbrido)

**Topologías** (`packages/local-identity/src/edge-authority.js`):

- `CENTRAL`: instancia central.
- `EDGE_HYBRID`: Edge híbrido.
- `EDGE_PERMANENT`: instalación local permanente.
- `STANDALONE_TERMINAL`: terminal autónoma.

**Identidad.** `runly.edge-identity/v1`, firmada por la clave raíz del Edge. Contiene:

- `edgeId` (UUIDv7)
- modo
- nombre
- empresa y sucursal
- `kid` de firma
- huella de la CA
- generación
- fecha de creación

**Verificaciones al arrancar.** El modo sale de la identidad firmada, nunca de una variable de entorno. `loadEdge` comprueba:

| Comprobación | Error si falla |
|---|---|
| Firma de la identidad | `IDENTITY_INVALID` |
| Clave operativa | `SIGNING_KEY_MISMATCH` |
| Huella de la CA | `CA_MISMATCH` |
| La base pertenece a este Edge | `DATABASE_MISMATCH` |

Una identidad editada (modo cambiado) impide el arranque: verificado en E12.

**Edge híbrido.**

- Contrato `runly.edge-delegation/v1`: firmado por una clave de la instancia central, con `notAfter` obligatorio (sin él, `NO_EXPIRY`), generación con *fencing* (`FENCED`), `WRONG_EDGE` y `EXPIRED`.
- `authorityFor` solo da a un Edge híbrido lo que la delegación nombra.
- No existe todavía el servicio de vinculación con la central (F03-C).

**Renovación sin internet.** En modo permanente, el Edge emite y renueva concesiones con su propia clave. Las rutas de renovación y revocación reutilizan el servicio existente.

## 5. Matriz de autoridad: DISEÑADO, con bloqueo efectivo IMPLEMENTADO Y PROBADO

Operaciones: leer, configurar, reservar, emitir, consumir, devolver, consolidar.

- `local` = la autoridad del establecimiento (el Edge en modo permanente; en híbrido, solo si se delegó).
- `terminal` = la emite la caja dentro de su concesión.
- `central` = solo la instancia central.

| Recurso | Matriz |
|---|---|
| Identidad | leer/configurar/emitir: local |
| Catálogo, precios, impuestos | leer/configurar: local |
| Inventario | leer/configurar/reservar/consumir/devolver: local; consolidar: central |
| Folios | leer/configurar/reservar: local; emitir: terminal (series y arrendamientos ADR-05) |
| Ventas, sesiones de caja | leer: local; emitir: terminal; consolidar: local |
| Devoluciones | leer/devolver/consolidar: local; emitir: terminal (autoridad exclusiva de F02-E2) |
| Autorizaciones | leer/configurar/emitir: local |
| Configuración documental | leer/configurar: local |
| Auditoría | leer/emitir: local; consolidar: central |

**Lo que el Edge sirve en F03-A** (`EDGE_IMPLEMENTED`):

- identidad
- catálogo y precios (lectura y configuración)
- lectura de impuestos
- lectura de configuración documental
- auditoría

**Todo lo demás** responde 409 `EDGE_AUTHORITY_NOT_IMPLEMENTED`, aunque la matriz se lo asigne: folios, cupos, consolidación de ventas y recuperación. La terminal conserva sus operaciones (S19c).

## 6. Servicio Edge: IMPLEMENTADO Y PROBADO

**CLI.** `edge.mjs`:

- `init`
- `add-admin` (contraseña por stdin, scrypt, mínimo 10 caracteres)
- `start` (imprime una línea JSON `ready`)

Nunca lee `.env` ni `DATABASE_URL`: la base se pasa explícitamente.

**HTTPS.**

- TLS ≥ 1.2.
- Certificado de servidor reemitido en cada arranque por la CA local, con los SAN de la dirección de escucha.
- Límites por cliente: 600 solicitudes por minuto y 10 inicios de sesión por minuto.

**Rutas.**

| Ruta | Acceso |
|---|---|
| `/edge/identity` | Pública: solo datos verificables. |
| `/auth/login` | Administradores locales; sesión en memoria de 8 h. |
| Aprovisionamiento, renovación, revocación y lista de dispositivos | Mismo servicio que la central, acotado a su empresa y sucursal (`EDGE_SCOPE`). |
| Sincronización de dispositivo | Filtrada por la matriz. |
| `/edge/status` | Administración. |
| `PATCH /edge/catalog/products/:id` | Precio y activación, auditado. |
| `/edge/admin` | Página de administración. |
| Cualquier otra | 404 |

**Auditoría.** En `AuditLog`, con `moduleKey` `runly.edge`:

- `edge.login`
- `edge.login.failed`
- `edge.terminal.provisioned`
- `edge.catalog.changed`

**No expone** SQL, shell, sistema de archivos, comandos nativos, credenciales centrales ni claves privadas. PostgreSQL no se publica a las cajas.

**Verificador.** `apps/api/scripts/verify-edge-service.mjs`: 13/13 PASS. Usa terminales sintéticas sobre PostgreSQL desechable.

## 7. Comunicación LAN segura: IMPLEMENTADO Y PROBADO (loopback), PENDIENTE (red física)

**PKI local** (`apps/api/src/edge/edge-pki.js`):

- CA ECDSA P-256 propia de cada Edge.
- Certificado de servidor con SAN DNS e IPv4.
- Codificador DER propio sobre `node:crypto`, sin dependencias nuevas.

**Fijación.**

- La terminal fija la huella SHA-256 de la CA durante el aprovisionamiento autenticado. La huella la muestra la administración del Edge en grupos de 4 caracteres.
- `net::client_pinned` (rustls 0.23, el mismo que usa reqwest):
  - no usa raíces públicas;
  - exige que la cadena presentada contenga la CA fijada;
  - luego verifica con el verificador WebPKI estándar (firmas, vigencia, nombre de host).
- TLS no se relaja y no se instala ningún certificado en Windows.

**Descubrimiento.**

- No se implementó mDNS: el descubrimiento no autentica.
- La dirección se escribe en el asistente junto con la huella.
- mDNS queda como comodidad para F03-E y nunca sustituye a la huella.

**Cambio de dirección.**

- El certificado se reemite al arrancar con las direcciones de `--host` y `--name`.
- Una caja vinculada solo habla con la base registrada (si no, `EDGE_LINKED`).
- Cambiar la dirección exige volver a aprovisionar contra la misma huella. Un flujo de "nueva dirección, misma huella" queda PENDIENTE para F03-D/E.

**Sin probar.** Ethernet o Wi-Fi entre equipos distintos. Todo lo probado fue loopback en un mismo equipo.

## 8. Aprovisionamiento de terminales: IMPLEMENTADO Y PROBADO

Recorrido del asistente con el campo opcional "Huella del servidor (Edge)":

1. **Identificar el Edge:** dirección y huella.
2. **Verificar su identidad:** `edge_probe` muestra nombre, modo y empresa antes de escribir credenciales. Con otra huella, `TLS_CERTIFICATE_REJECTED` sin enviar nada.
3. **Solicitar vinculación y obtener aprobación administrativa:** sesión de un administrador local del Edge.
4. **Elegir sucursal:** el asistente solo ve la empresa, la sucursal y las cajas del Edge.
5. **Registrar la clave de dispositivo:** prueba de posesión.
6. **Recibir la concesión:** firmada por el Edge, con el Edge como instancia de confianza y su clave raíz como autoridad de recuperación.
7. **Comprobar el Edge:** debe coincidir la huella y la empresa (si no, `EDGE_MISMATCH`).
8. **Primera descarga:** el catálogo completo; los folios y cupos se rechazan con el motivo.
9. **Capacidades:** `/edge/identity`.
10. **Reinicio:** conserva identidad y vínculo (S10).

**Separación de autoridades.**

- Una terminal autónoma existente no se convierte sola: su confianza fijada es otra instancia (`WRONG_INSTANCE`).
- Una terminal vinculada a un Edge solo se reaprovisiona contra ese Edge (si no, `EDGE_LINKED`).
- No se borran operaciones pendientes.
- Sin huella, el comportamiento de rc.1 no cambia: `https-lab` y `till-lab` pasan.

## 9. Catálogo compartido: IMPLEMENTADO Y PROBADO

- Misma proyección de F02: productos, variantes, SKU, códigos de barras, precios, impuestos, categorías y versiones, con cursor y manifiesto.
- Las dos cajas reciben el mismo catálogo: 330 artículos, mismo cursor y mismo resumen (S5).
- Un cambio de precio autorizado en el Edge llega a ambas por cursor sin internet (S6 y S7), sobrevive al reinicio del Edge y queda auditado.

**No probado contra el Edge**, aunque está cubierto por los laboratorios F02 sobre la misma proyección:

- productos desactivados con `PATCH enabled:false`;
- invalidación completa del manifiesto.

**No se declara** disponibilidad compartida de existencias.

## 10. Laboratorio integrado (`apps/local-runtime/scripts/edge-lab.mjs`): PASS

**Recursos.** Un proceso Edge (permanente, CA propia) sobre PostgreSQL 18 desechable. Dos procesos Runly POS release-lab independientes, cada uno con:

- carpeta marcada propia;
- perfil WebView2 propio;
- clave de dispositivo propia.

**Fixtures.**

- Empresa sintética, sucursal, 300 productos.
- Cajero y supervisor con PIN.
- Administrador local del Edge.

**Qué es exactamente.**

- Las terminales no reciben la CA de laboratorio (`RUNLY_LR_LAB_CA_PEM` vacío): solo confían en la huella fijada.
- Son dos procesos en un mismo equipo comunicándose por loopback. No es una red física entre equipos distintos.
- La "pérdida de internet" consiste en que la instancia central no responde (su interruptor de fallos), más un censo de conexiones TCP de cada proceso, incluidos los hijos de WebView2: ninguna dirección remota fuera de loopback.
- La red real del equipo no se tocó.

| # | Escenario | Evidencia |
|---|---|---|
| 1 | Inicialización | S1: Edge permanente, HTTPS propio; `init` 0.67 s |
| 2 | Identidad persistente | S11-12: mismo `edgeId` y CA tras reiniciar; E12: identidad manipulada no arranca |
| 3 | Aprovisionamiento de ambas | S3: asistente real (DOM) en las dos cajas; ids distintos; confianza = Edge; vínculo con la huella |
| 4 | Autenticación | S4: PIN local en cada caja; PIN erróneo rechazado; administrador del Edge (E4) |
| 5 | Catálogo compartido | S5: 330 = 330, proyección COMPLETE |
| 6 | Cambio autorizado | S6: 200 con sesión, 401 sin sesión, auditado |
| 7 | Actualización en ambas | S7: nuevo precio en las dos por cursor |
| 8 | Sin acceso exterior | S8: central caída; censo sin conexiones fuera de loopback |
| 9 | Continuidad LAN | S9: ambas sincronizan con el Edge |
| 10 | Reinicio de terminal sin internet | S10: identidad, vínculo y catálogo conservados |
| 11 | Reinicio del Edge | S11-12: misma dirección, 0.44 s |
| 12 | Recuperación de configuración | S11-12 / S12b: precio y administradores conservados; las sesiones de administración no sobreviven (401, nuevo inicio) |
| 13 | Reconexión de ambas | S13/S20: sin intervención, 61 ms las dos |
| 14 | Revocación | S14: revocada desde la administración del Edge; la otra sigue |
| 15 | Dispositivo desconocido | S15: 401 |
| 16 | Otro ámbito empresarial | S16a (caja real, `EDGE_SCOPE`) y S16b (otra sucursal y otra empresa, 403) |
| 17 | Identidad Edge incorrecta | S17a (otra huella), S17b (`EDGE_LINKED`), S17c (impostor en la misma dirección con otra CA: `TLS_CERTIFICATE_REJECTED`) |
| 18 | Pérdida del Edge | S18: `UNREACHABLE`; catálogo e identidad locales intactos |
| 19 | Comportamiento seguro sin autoridad | S19a (folios y cupos 409, el asistente no abre la caja), S19b (no se confirma una venta sin folio), S19c (la operación de caja queda pendiente con `EDGE_AUTHORITY_NOT_IMPLEMENTED`) |
| 20 | Recuperación de comunicación | S13/S20 |

**Indicadores en la caja.**

- "Conectado a Edge <nombre> (red local de la sucursal; no requiere internet)".
- La dirección de sincronización es de solo lectura cuando la caja está vinculada.
- Motivos específicos: Edge no disponible, certificado distinto, el Edge todavía no consolida ventas.
- La falta de internet no marca la caja como desconectada mientras el Edge responde.

## 11. Matriz de pruebas de autoridad y seguridad (sección 26 del encargo)

| Caso | Evidencia |
|---|---|
| Dos terminales autorizadas | edge-lab S3-S9 |
| Dispositivo desconocido | S15, E9 |
| Dispositivo revocado | S14, E11 (410 REVOKED) |
| Empresa incorrecta | S16a, S16b, E6 |
| Sucursal incorrecta | S16b, E6 |
| Edge incorrecto | S17a, S17b, S17c |
| Identidad manipulada | E12 |
| Certificado incorrecto | S17c, E3; https-lab H3/H4 (instancia) |
| Manifiesto de confianza antiguo | Rust `trust_wiring` (ROLLBACK, hueco), vectores 16 |
| Clave retirada | Rust y JS (sección 3.2), `KEY_RETIRED` en la instancia |
| Reinicio | S10, S11-12 |
| Cambio de dirección local | Diseño (sección 7); S17b demuestra que no hay cambio silencioso |
| Pérdida de internet | S8, S9 |
| Pérdida del Edge | S18 |
| Cambio no autorizado de autoridad | `WRONG_INSTANCE`, `EDGE_LINKED`, identidad con modo cambiado (E12), delegación `FENCED`/`NO_EXPIRY` (contratos) |
| Catálogo incompleto | S19a: el asistente no habilita la venta sin recursos; F02 `till-lab` |
| Catálogo invalidado | Laboratorios F02 sobre la misma proyección; no repetido contra el Edge |
| Asumir autoridad comercial sin concesión | E8, S19a-c (409) |
| Conservación de operaciones previas | S19c, S10; `install-lab` (actualización con pendientes) |
| Compatibilidad con POS autónomo | https-lab, till-lab, receipt-lab, refund-lab sin huella (sección 13) |

## 12. Contratos de diseño para F03-B, F03-C y F03-D (DISEÑADO)

### 12.1 Inventario compartido (F03-B)

**Una autoridad transaccional por unidad.**

- En una sucursal con Edge, el Edge reserva y consume en su PostgreSQL, en transacción con bloqueo por fila, reutilizando el servicio de cupos de existencias de F02.
- Las cajas conectadas consultan la disponibilidad común y piden reservas al Edge. No sincronizan copias optimistas de inventario entre sí.

**Fuentes de stock.**

- Stock del establecimiento: Edge permanente.
- Stock delegado por la central: Edge híbrido, con delegación con generación y vigencia.

**Última unidad.** Gana la primera reserva confirmada por el Edge. La segunda recibe `INSUFFICIENT_STOCK` antes de cobrar.

**Contingencia.** Cupos predelegados por caja (el modelo F02 de `stock-quotas`), descontados del disponible del Edge mientras estén vigentes.

**Devoluciones y ajustes.** Pasan por la autoridad que consumió (Edge o central), nunca por las dos.

### 12.2 Folios, sesiones y devoluciones (F03-B)

- **Folios.** ADR-05 sin cambios: series por terminal y arrendamientos de rangos.
  - El Edge arrienda rangos solo de series que la central le transfirió (híbrido) o que creó (permanente).
  - Un rango ya entregado a un dispositivo autónomo nunca se vuelve a arrendar.
  - No se renumeran comprobantes.
- **Sesiones de caja.** Una por terminal; el Edge las consolida.
- **Devoluciones.** Autoridad de devolución exclusiva (F02-E2) para la venta de origen.
  - El Edge la registra.
  - Una caja que consulta a la central y otra que consulta al Edge no pueden devolver dos veces: la central rechaza la devolución de una venta cuya autoridad de devolución es un Edge hasta que este la libere.

### 12.3 Contingencia por caída del Edge (F03-D)

Estados de la caja:

| Estado | Comportamiento |
|---|---|
| Edge disponible | Normal. |
| Sin internet, Edge operativo | Normal: el indicador lo dice (implementado). |
| Edge no disponible | Las operaciones protegidas se bloquean salvo cupos y rangos predelegados vigentes. Datos, carritos e incidencias se conservan (implementado para catálogo e identidad). |
| Conexión recuperada | Reintento automático con los mismos ids (implementado en sincronización). |
| Terminal autónoma autorizada | Solo con concesión explícita, nunca por caída. |
| Operaciones pendientes | Se conservan y se reenvían. |
| Conflicto de autoridad | Se bloquea y se resuelve manualmente. |

La caída del Edge nunca hace que las cajas asuman la autoridad del inventario compartido.

### 12.4 Sincronización Terminal → Edge → Central (F03-C)

Se reutiliza el protocolo F02-E: operación con `opId` y `originDeviceId`, dependencias, acuses firmados, bandeja de entrada y salida, deduplicación por `opId`, conciliación y recuperación.

- **Identidad y emisión.** La venta conserva su identidad y su emisor (la terminal) al pasar por el Edge. El Edge añade su firma de reenvío y su generación de delegación.
- **Estados de consolidación.** "Recibida por el Edge" y "consolidada en la central" son estados distintos.
- **Retención en el Edge.** Conserva cada operación hasta tener el acuse verificable de la central cuando el modo es híbrido.
- **Secuencia.** Una por Edge y por origen.

## 13. Regresiones

| Suite | Resultado |
|---|---|
| Runtime Rust (`cargo test --features lab`) | 82/82 |
| JS identidad local + Edge + compatibilidad + servicios offline | 50/50 |
| Rutas POS de la API | 82/82 |
| `notes-storage-gate` | 4/4, se ejecuta (no omitida) |
| `api-entrypoint` | 2/2, se ejecuta (no omitida) |
| `verify-edge-service` | 13/13 |
| `verify-pos-migrations-upgrade` | 9/9 |
| `check-migrations` | PASS (324) |
| Laboratorios POS | Ver sección 14 |
| `pnpm build:web` | No ejecutada: no se tocó la web del ERP |

**Omitidas.**

- `pnpm build:web`: no se tocó la web del ERP.
- Suites del instalador: no se cambió el instalador del ERP.
- Suites de MirAI y Home: ajenas.

## 14. Laboratorios POS y commits de cierre

**Binarios.** Todo con la compilación final:

- release-lab y producto `0.9.0-rc.2`;
- debug `target-pos`, reconstruida tras detectar que estaba obsoleta: la primera corrida de `till-lab` usó un binario viejo y falló C0.

| Laboratorio | Resultado |
|---|---|
| `edge-lab` | PASS, 20 escenarios (tres corridas) |
| `till-lab` | PASS, 31 OK (C0 incluido) |
| `https-lab` | PASS, 21 OK. El laboratorio se ajustó al nuevo campo de huella del asistente. Una corrida anterior abortó al arrancar WebView2 (la página no apareció); se repitió sin cambios y pasó. |
| `receipt-lab` | PASS, 21 OK |
| `refund-lab` | PASS, 21 OK |
| `install-lab` | 6 de 7 corridas PASS (ver abajo) |

**Detalle de `install-lab`.**

- Incluye la actualización de un almacén rc.1, con SQLite antigua, caja abierta y 5 ventas pendientes, a 0.9.0-rc.2 con SQLite 3.54+.
- I8: 16/18 ciclos (sección 3.5).
- La corrida 6 abortó en I4: tras matar a los 700 ms un instalador de actualización, el siguiente instalador silencioso terminó con error. Es intermitente: 1 de 8 corridas. La hipótesis es que el instalador muerto aún retenía un archivo del programa.
- El almacén vive fuera de la carpeta del programa y ese paso no lo toca. Repetir el instalador es el procedimiento del runbook.
- No se corrigió en F03-A.

**Commits de cierre.**

| SHA | Contenido |
|---|---|
| `ead08e675` | F8 |
| `5b13fb7fb` | Vínculo Edge en la terminal, laboratorio integrado, alcance de opciones en el Edge |
| `317c638f4` | Desinstalación tras cierre forzado |
| (este documento) | Documentación |

## 15. Mediciones (laboratorio, un equipo, loopback)

| Medida | Valor |
|---|---|
| `edge init` | 0.67 s |
| Arranque hasta listo (proceso) | 0.45 s (0.18 s internos) |
| Reinicio del Edge | 0.44 s |
| Edge en reposo | CPU 0 %, RSS 191 MB |
| PostgreSQL 18 en reposo (contenedor) | CPU 0.03 %, 151 MB |
| Base con 300 productos | 28 MB; datos del Edge 2 KB |
| Inicio de sesión de administrador | p50 80 ms (scrypt) |
| Página de catálogo de 100, secuencial | p50 26 ms / p95 30 ms |
| Identidad, 50 concurrentes | p50 55 ms / p95 58 ms |
| Catálogo de 100, 40 terminales simuladas concurrentes | p50 229 ms / p95 299 ms |
| Aprovisionamiento + primera descarga por caja | 0.35 s |
| Ambas cajas tras un cambio de precio | 42-58 ms |
| Reconexión de ambas tras reiniciar el Edge | 61 ms |

**Requisitos observados.** Unos 350 MB de RAM entre Edge y PostgreSQL en reposo, y disco del orden de decenas de MB por cada mil productos. No se midió en un mini-PC real ni con Windows nativo de PostgreSQL: no se promete compatibilidad con cualquier equipo.

**Módulos innecesarios en sucursal** que el perfil Edge no carga:

- Supabase (GoTrue, Kong, Realtime, Storage, PostgREST)
- el ERP web
- el worker
- MirAI
- archivos

## 16. Seguridad

| Aspecto | Estado |
|---|---|
| Mínimo privilegio | Solo rutas de dispositivo, catálogo y administración. |
| Aislamiento empresarial y de sucursal | `EDGE_SCOPE` en cabecera, opciones y aprovisionamiento. |
| Dispositivos | Prueba Ed25519 por solicitud. |
| Administradores | Locales con scrypt y límite de intentos. |
| Identidad del servidor | Fijación de CA. |
| Claves | Fuera de la base; raíz en custodia separada. |
| TLS | ≥ 1.2. |
| Límites | Por cliente. |
| Auditoría | `AuditLog`. |
| Revocación | Efectiva en el siguiente contacto de la caja. No es instantánea sin comunicación. |
| Diagnóstico y producción | Separados: el laboratorio usa compilaciones release-lab marcadas. |
| Endpoints de laboratorio en el Edge | No hay. |
| Configuración incompleta | Cierra: el Edge no arranca sin identidad válida, base propia ni CA coincidente. |

**Pendiente de seguridad.**

- Claves del Edge sin DPAPI ni TPM (F03-D).
- Sesiones de administración en memoria.
- Sin MFA local.
- Página de administración propia en lugar de reutilizar la pantalla de Identidad > Dispositivos: el Edge no sirve el ERP web. Es mínima, en español, con modo claro y oscuro y foco visible.

## 17. Pendientes de distribución (sin cambios, no se resolvieron con excepciones)

- Authenticode.
- Certificado público para el binario final.
- DPAPI entre cuentas en una VM.
- Clonación totalmente desconectada.
- Piloto de días naturales.
- Escalado real de Windows.
- Pantalla táctil, escáner e impresora térmica físicos.
- Android.
- Aplicación de migraciones en entornos autorizados.
- **Del Edge:** red física entre equipos, PostgreSQL nativo en Windows, instalador y servicio de Windows/Linux, respaldo y restauración.

## 18. Riesgos y bloqueos

**Riesgos.**

1. Claves del Edge solo con ACL de usuario.
2. Un único PostgreSQL por Edge, sin respaldo automatizado.
3. Sin probar en LAN física ni en Wi-Fi.
4. Las sesiones de administración se pierden al reiniciar.
5. Las cajas vinculadas al Edge no pueden vender hasta F03-B, porque no hay folios del Edge. Es deliberado.

**Bloqueos externos.** Ninguno para F03-B.

## 19. Propuesta F03-B y siguientes

Se mantiene la división del encargo; encaja con el plan maestro (F03 después de F02 y antes de F05-F07).

**F03-B: autoridad comercial compartida.**

- Habilitar en `EDGE_IMPLEMENTED`:
  - `folios.reserve`;
  - `inventory.reserve/consume/return`;
  - `sales.consolidate`;
  - `cashSessions.consolidate`;
  - `refunds.return/consolidate`.
- Reutilizar en el Edge el servicio de bandeja comercial F02-E y el de devoluciones F02-E2.
- Laboratorio de dos cajas con:
  - venta concurrente de la última unidad;
  - folios sin colisión;
  - devolución desde la otra caja;
  - doble devolución rechazada.
- Medir concurrencia.

**F03-C.**

- Vinculación del Edge híbrido con la central (delegaciones firmadas con vigencia y *fencing*).
- Reenvío Terminal → Edge → Central con acuses.
- Varias sucursales.

**F03-D.**

- Respaldo y restauración.
- Reemplazo del servidor con la custodia raíz.
- DPAPI/TPM.
- Contingencia con cupos predelegados.
- Cambio de dirección con la misma huella.

**F03-E.**

- Instalador del Edge.
- Actualización.
- Medición en hardware real y LAN física.
- Piloto.

## 20. Dictámenes

| Área | Dictamen |
|---|---|
| Arquitectura Edge | APTO |
| Seguridad SQLite | APTO |
| Retirada de confianza | APTO |
| Custodia de recuperación | APTO CON CONDICIONES (claves del Edge sin DPAPI/TPM; procedimiento de custodia real por definir con el propietario) |
| Migraciones | APTO |
| Servicio local | APTO CON CONDICIONES (laboratorio; sin instalador ni servicio del sistema) |
| Identidad Edge | APTO (permanente); APTO CON CONDICIONES (híbrido: solo contrato) |
| Aprovisionamiento | APTO |
| Comunicación segura LAN | APTO CON CONDICIONES (probado en loopback; falta red física) |
| Catálogo compartido | APTO |
| Administración | APTO CON CONDICIONES (mínima, propia del Edge) |
| Compatibilidad POS Windows | APTO (sin huella, comportamiento rc.1; con huella, vínculo Edge) |
| Operación sin internet | APTO (para catálogo, identidad y revocación; la venta compartida es F03-B) |
| Autoridad comercial | APTO (matriz y bloqueo efectivo) |
| Contratos de inventario | APTO CON CONDICIONES (diseño; sin servicio) |
| Contratos de folios | APTO CON CONDICIONES (diseño) |
| Contratos de devoluciones | APTO CON CONDICIONES (diseño) |
| Preparación de sincronización | APTO CON CONDICIONES (diseño; contrato de delegación probado) |
| Rendimiento | APTO CON CONDICIONES (medido en laboratorio, no en mini-PC) |
| Aislamiento | APTO |
| Regresiones | APTO CON CONDICIONES (todo PASS salvo `install-lab`: I8 16/18 ciclos e I4 intermitente 1/8, sección 14) |
| Inicio de F03-B | APTO (sin bloqueos; no se inició) |

Producción y distribución del Edge: **NO APTO**. F03-A no habilita Edge en producción.
