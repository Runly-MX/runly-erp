# Runly Offline F01-B: recuperación de módulos, conectividad y seguridad ante conflictos

Fecha: 2026-12-04. Plan maestro: [RUNLY_OFFLINE_POS_EDGE_MASTER_PLAN.md](RUNLY_OFFLINE_POS_EDGE_MASTER_PLAN.md).
Entrega anterior: [RUNLY_OFFLINE_F01A_STABILIZATION.md](RUNLY_OFFLINE_F01A_STABILIZATION.md).

Esta entrega **no** habilita POS autónomo, Edge, nuevos folios, SQL remoto ni autenticación offline.

## 1. SHA

| Momento | SHA |
|---|---|
| Inicial | `479249a08fcad7cd9c9b995a8d09eb7e148cb01b` |
| Código F01-B | `36665ccba` (feat(offline): F01-B probe-based availability, local reads, versioned offline writes and conflict resolution) |
| Final | ver commit de este documento |

## 2. Nomenclatura

El encargo de F01-B llama "D2" a los conflictos de escritura. En F00, D2 es otra cosa: "sin arranque en frío
offline del ERP ni de la caja". Para no mezclar ambos:

| Encargo F01-B | Registro F00/F01 | Estado |
|---|---|---|
| D6 detección de disponibilidad | D6 | Corregido |
| D3 lectura local | D3 | Corregido para los recursos declarados |
| "D2" conflictos | **D16** (nuevo en este registro) | Corregido para contactos; sin escritura offline en el resto |
| — | D2 arranque en frío | **Contenido** (sección 4.4) |

## 3. Causas raíz y hallazgos nuevos

| ID | Defecto | Causa raíz | Corrección |
|---|---|---|---|
| D6 | Con Wi-Fi sin servidor la escritura fallaba en vez de encolarse; con LAN sin internet, el navegador podía declarar "sin conexión". | El SDK decidía con `navigator.onLine`, que sólo indica si hay interfaz de red. | El SDK pregunta al detector por sonda (`isReachable`). Sección 4.1. |
| D3 | `offline_records` se descargaba y ninguna pantalla lo leía (salvo Calendario). | No existía una capa que respondiera las lecturas desde el dispositivo; `shouldDehydrateQuery: () => false`. | `instanceFetch` + `local-reader`. Sección 4.2. |
| D16 | Una edición offline se aplicaba con LWW sobre cambios posteriores. | El push no conocía la versión de partida. | Versión y valores base por operación; decisión en el servidor. Sección 4.3. |
| N8 | El formulario de contactos manda canales, direcciones y personas anidados; el manejador genérico de push no podía aplicarlos y además saltaba validación, eventos de dominio y actividad. | Push genérico escribiendo con Prisma directo. | Contactos se aplica con `createContactsService` dentro de la misma transacción (`joinTransaction`); la actividad corre después del commit (`onApplied`) y nunca en una repetición. |
| N9 | Un payload de push podía escribir `companyId`, `id`, `userProfileId` o fechas de sistema. | Sin lista de campos protegidos. | `FORBIDDEN_FIELDS` → `PERMISSION_DENIED`. |
| N10 | Catálogo y Ledger estaban en `OFFLINE_MODULES`: se descargaban (o se dejaba navegar a Ledger sin conexión) sin ninguna pantalla capaz de usarlos. | Lista manual sin contrato. | Contrato de capacidades (4.5); ambos fuera. |
| N11 | Dos ediciones offline del mismo registro con claves distintas, enviadas a la vez, podían pasar ambas la verificación contra la misma versión vieja (actualización perdida). | El bloqueo de F01-A es por clave de idempotencia, no por registro; READ COMMITTED. | Bloqueo consultivo por registro, siempre después del de la clave (sin ciclo). Reproducido en PostgreSQL real: sin el bloqueo el escenario 12 falla 3 de 3 corridas; con él pasa. |
| N12 | Con el detector en "sin conexión", React Query pausaba **todas** las consultas y mutaciones: ni la lectura local ni la cola offline se ejecutaban desde la UI; el detalle de contacto mostraba "Este contacto no existe". | `onlineManager.setOnline(detector)` (F01-A y anterior). | React Query siempre en línea; `instanceFetch` y el SDK deciden. Encontrado en el navegador real, no en pruebas unitarias. |
| N13 | Cada miembro con `hr.employee.read` descargaba el expediente completo de empleados (correo y teléfono personal, contactos de emergencia, notas, metadatos, baja). | El pull de RH serializaba la fila completa. | `EMPLOYEE_OFFLINE_SELECT`: sólo directorio laboral. |

## 4. Cambios y contratos

### 4.1 Disponibilidad (D6)

`OnlineDetector` (`packages/offline/src/online-detector.js`) clasifica:

| Estado | Significado | Origen |
|---|---|---|
| `online` | La instancia responde | HEAD `/health` 2xx, o cualquier respuesta no-gateway de una petición real |
| `degraded` | Responde con error de servidor | `/health` 5xx distinto de 502/503/504 |
| `unreachable` | Hay red pero la instancia no contesta | timeout 5 s, error de red, 502/503/504 |
| `offline` | Sin interfaz de red | `navigator.onLine === false` (sin enviar sonda) |

- Backoff 5 s ×2 hasta 60 s con jitter ±20 %; latido de 60 s omitido con la pestaña oculta; sondas por eventos
  (`online`, `offline`, `visibilitychange`, `pageshow` persistido, `navigator.connection`), como máximo una cada 2 s.
- La sesión expirada (401), el permiso revocado (403) y los errores funcionales (400/404/409/422) son respuestas del
  servidor: marcan la instancia como disponible y llegan al llamador; nunca se encolan.
- SDK (`packages/sdk/src/index.js`): una escritura se encola sólo si es una operación declarada (`canQueue`), no es
  `FormData` ni `onlineOnly`, y la instancia no es alcanzable. Si se envió y no hubo respuesta: un UPDATE se encola
  (la verificación de versión hace seguro el reenvío); un CREATE devuelve `OUTCOME_UNKNOWN` y no se repite. 502/503
  se encola (el gateway no aplicó). Las rutas fuera del contrato conservan el error original (la recuperación de POS
  no cambia).

### 4.2 Lectura local (D3)

- `instanceFetch` (`packages/offline/src/instance-fetch.js`): un único `fetch` para el SDK, `RunlyTable`
  (`setHostFetch`) y `companyFetch`. Sólo actúa sobre el origen de la instancia. Instancia no alcanzable → lectura
  declarada se responde local sin tocar la red; error de red o 502/503/504 → respaldo local y sonda; cualquier otra
  respuesta (incluidos 401/403) es la respuesta.
- `local-reader` (`packages/offline/src/local-reader.js`) responde con el mismo sobre que el servidor y cabeceras
  `X-Runly-Offline: local`, `X-Runly-Offline-Synced-At`, `X-Runly-Offline-Complete`. Antes de responder verifica:
  sesión y empresa (`409` si la cabecera de empresa cambió), permiso `.read` (`403`), cobertura descargada
  (`OFFLINE_NOT_DOWNLOADED`), antigüedad máxima (`OFFLINE_EXPIRED`) y completitud: una lista vacía o un detalle
  ausente en una copia parcial devuelve `OFFLINE_INCOMPLETE` (503), nunca "no hay registros".
- La UI lo dice: barra `OfflineDataNotice` bajo la barra superior ("Servidor no disponible. Mostrando datos
  guardados en este dispositivo, actualizados hace N min", copia incompleta, datos sensibles no guardados) y el
  control de sincronización con el estado de conectividad.
- Pull (`sync-engine.js`): metadatos en `sync_state ['_meta','pull']`. Resincronización completa cada 24 h o al
  cambiar el conjunto de módulos, con barrido de filas no sucias anteriores a la generación (borrados duros del
  servidor desaparecen); el servidor devuelve `readable` y el cliente purga entidades que dejó de poder leer; la
  primera descarga interrumpida se reanuda desde su última página; bases de F01-A reciben pull completo.

### 4.3 Escritura y conflictos (D16)

Cada operación conserva: id de operación, clave de idempotencia, id de registro, versión base
(`clientUpdatedAt` = `updatedAt` local), valores base de los campos enviados más `enabled`, payload, actor,
empresa e instancia (por la base de datos por identidad).

Decisión del servidor (`apps/api/src/services/sync-conflict.js`), en orden:

1. Versión igual → aplicar.
2. Todos los campos enviados ya tienen ese valor en el servidor → `OK` confirmado sin escribir (respuesta perdida).
3. Sin base → conflicto `NO_BASE`.
4. Registro desactivado después de la base → conflicto `DELETED`.
5. Estrategia `version-merge` y ningún campo cambiado por ambos lados → aplicar sólo los campos propios (`merged`).
6. Si no → conflicto `CHANGED` con los campos en choque.

Un conflicto no consume la clave: la misma operación puede reenviarse después de resolverla. El cliente guarda en
`conflicts` los valores base, locales y del servidor, el motivo y los campos.

Resolución (sólo con permiso `<recurso>.update`, verificado en cliente y de nuevo en servidor):

- **Conservar versión del servidor**: la operación pasa a `DISCARDED` (se conserva con su payload como registro de
  auditoría 30 días) y la copia local toma los valores del servidor.
- **Aplicar mi cambio sobre la versión actual**: misma operación y misma clave, rebasada a la versión del servidor;
  vuelve a pasar la verificación. No disponible para `DELETED`.
- No existe acción genérica de "forzar". Descartar una operación fallida pide confirmación.

Fusión automática sólo en contactos (campos de perfil). Nunca en datos financieros, permisos, existencias ni
credenciales: ninguno de ellos tiene escritura offline.

### 4.4 Arranque en frío (D2, contenido)

Recargar o abrir el ERP sin la instancia muestra la pantalla "Sin conexión. No se puede conectar con el servidor"
con Reintentar (verificado en el navegador). No se abre el shell con un token vencido ni se reutiliza una sesión
sin validar. La lectura local funciona dentro de una sesión ya iniciada; la cola sobrevive al cierre y se envía al
volver. Recuperar el arranque en frío requiere autenticación offline segura (ADR-04, F02).

### 4.5 Contrato de capacidades

`packages/offline/src/offline-capabilities.js` reemplaza `OFFLINE_MODULES`/`ROUTE_MAP` (que ahora se derivan de él).
Cada recurso declara módulo, entidad, permiso, lectura (rutas del lector), escritura (operaciones y rutas),
estrategia, antigüedad máxima y campos omitidos. Lo que no está declarado es online.

## 5. Matriz por entidad y operación

Niveles: ONLINE_ONLY, OFFLINE_READ, OFFLINE_WRITE, LOCAL_AUTONOMOUS.

| Módulo / entidad | Operación | Antes (F01-A) | Después (F01-B) | Estado |
|---|---|---|---|---|
| Contactos / contacto | Lista, búsqueda, filtros, orden, resumen, etiquetas | Descargado, no leído | OFFLINE_READ (7 días) | Implementado y verificado (navegador) |
| Contactos / contacto | Detalle y perfil | Descargado, no leído | OFFLINE_READ | Implementado y verificado (navegador) |
| Contactos / contacto | Crear | Encolado por `navigator.onLine`, push genérico | OFFLINE_WRITE vía servicio de contactos | Implementado y verificado (unidad + PostgreSQL); navegador sólo edición |
| Contactos / contacto | Editar | LWW | OFFLINE_WRITE con versión, fusión y conflicto | Implementado y verificado (navegador + PostgreSQL) |
| Contactos / contacto | Activar/desactivar, foto, conexiones, adjuntos, duplicados, picker, exportar | Fallaban sin red | ONLINE_ONLY | No compatible en esta entrega |
| RH / empleado | Directorio (lista, detalle, jefe, reportes, departamento) | Descargado completo, no leído | OFFLINE_READ (3 días, campos sensibles omitidos) | Implementado; verificado en unidad |
| RH / empleado | Crear, editar | Encolado (LWW) | ONLINE_ONLY | Retirado (riesgo de datos personales; sin UI de conflicto adecuada) |
| RH / departamento, puesto | Lista | Descargado, no leído | OFFLINE_READ (7 días) | Implementado; verificado en unidad |
| RH / departamento, puesto | Escribir | Encolado (LWW) | ONLINE_ONLY | Retirado; manejadores conservados para drenar colas antiguas, con versión |
| Calendario / calendario, evento | Lectura | OFFLINE_READ propio (`useCalendarData`) | Igual | Verificado sin cambios (43/43) |
| Calendario | Escritura | ONLINE_ONLY | ONLINE_ONLY | Sin cambios |
| Catálogo | Todo | Descargado, sin lector; escritura encolada | ONLINE_ONLY | Bloqueado: las listas usan consultas de Commerce que no se reproducen localmente sin duplicar reglas |
| Ledger | Todo | Listado como offline (D1) | ONLINE_ONLY | Bloqueado por D1 (sin SQL remoto); recuperación en runtime local (ADR-04) |
| Flotilla (`custom.fleet`) | Todo | Excluido en F01-A | ONLINE_ONLY | Investigado: módulo RME3 con tablas de Runly ORM; necesita un lector genérico de vistas RME3, no un parche por pantalla |
| Kiosco de Asistencia | Marcajes | LOCAL_AUTONOMOUS propio | Igual | Referencia; no modificado (pruebas 43/43 junto con Calendario) |
| POS | Venta | Recuperación propia | Igual | Fuera de alcance; rutas fuera del contrato conservan su error |

## 6. Seguridad

| Control | Evidencia |
|---|---|
| Minimización RH | `EMPLOYEE_OFFLINE_SELECT`; prueba del lector: `personal_email` nulo; el recurso declara `omitted`. |
| Descarga sólo con permiso | Pull fail-closed por permiso (F00/F01-A); `readable` purga lo retirado (prueba "withdrawn permission"); navegador: rol sólo contactos descargó 3 000 contactos y ninguna otra entidad. |
| Permiso en cada lectura local | 403 local sin `.read`; puestos requieren su propio permiso (pruebas del lector). |
| Aislamiento | Base por instancia+usuario+empresa (`runly-offline-v2:<api>:<user>:<company>`, escenarios 16-18); cabecera de empresa distinta → 409; pull de otra empresa nunca aparece (PostgreSQL). |
| Campos de tenencia | `FORBIDDEN_FIELDS` → `PERMISSION_DENIED` (prueba de unidad). |
| Sin auth offline | El lector exige sesión; sin instancia no se arranca el shell (4.4); 401 en push libera el lote sin gastar reintentos (F01-A). |
| Resolución autorizada | `apply-mine` exige `<recurso>.update` en cliente; el servidor vuelve a verificar al reenviar. |
| Privacidad del repositorio | `node scripts/check-repository-privacy.mjs`: 0 hallazgos. |

## 7. Pruebas de los 25 escenarios

Tipos: U = unidad (Node, fake-indexeddb), PG = PostgreSQL 18 real desechable (`scripts/test-sync-postgres.mjs`),
N = navegador real Chromium sobre stack desechable propio (`.e2e/f01b-offline-lab.mjs`, Supabase en Docker, API y
web en puertos propios; nunca 4010/5173).

| # | Escenario | Tipo | Resultado | Evidencia | Limitaciones |
|---|---|---|---|---|---|
| 1 | Internet disponible, instancia inaccesible | U, N | Pasa | detector "scenario 1"; instance fetch "scenario 1"; navegador con `navigator.onLine=true` y API bloqueada | — |
| 2 | Instancia por LAN sin internet | U | Pasa | detector "scenario 2" (la sonda va a la instancia) | No probado con la interfaz de internet realmente cortada |
| 3 | API recuperada tras interrupción | U, N | Pasa | detector "scenario 3" (backoff con jitter); navegador: reconexión y envío en 5 s | — |
| 4 | Timeout antes de aplicar | U | Pasa | SDK "scenarios 4-6": instancia no alcanzable → encola sin enviar | — |
| 5 | Timeout después de aplicar | U, PG | Pasa | SDK: UPDATE se encola, CREATE `OUTCOME_UNKNOWN`; PG "already applied" confirma sin escribir | Un CREATE con resultado desconocido requiere revisión manual |
| 6 | Reintento con la identidad original | U, PG | Pasa | PG "lost response and engine restart" (F01-A) y "scenario 15 end to end" (misma clave, 1 registro en log) | — |
| 7 | Rechazo por permisos sin encolar | U | Pasa | SDK "scenario 7" (400/403/409/422/500); instance fetch: 403 nunca se sustituye por datos locales | — |
| 8 | Lectura offline de lo descargado | U, N | Pasa | lector "scenario 8"; navegador: lista y detalle con API bloqueada | — |
| 9 | Búsqueda y filtros locales | U, N | Pasa | lector "scenario 9" (acentos, canales, personas, tipo, etiqueta, orden); navegador: nombre y correo | Filtros avanzados del servidor no declarados → no se sirven local |
| 10 | Copia parcial | U | Pasa | lector "scenario 10"; f01b "interrupted first download is partial" | — |
| 11 | Creado offline y sincronizado | U, PG | Pasa | transporte CREATE; PG "offline contact create runs through the contacts service" (reenvío no duplica) | En navegador sólo se validó edición |
| 12 | Editado por dos usuarios | PG | Pasa | PG "scenario 12": campos distintos se fusionan; mismo campo → un OK y un CONFLICT | Requirió N11 |
| 13 | Eliminado mientras otro edita offline | PG | Pasa | PG "scenarios 13-14": `DELETED`, sin cambios | Borrado duro: desaparece del dispositivo en ≤ 24 h |
| 14 | Conflicto de versiones | U, PG, N | Pasa | PG `CHANGED` con valores actuales y clave no consumida; navegador: conflicto real sin sobrescribir | — |
| 15 | Resolución autorizada | U, PG, N | Pasa | f01b "scenario 15" y "in favour of the server"; PG end to end; navegador: diálogo con original/local/servidor y "Aplicar mi cambio" | Popover queda abierto detrás del diálogo |
| 16 | Cambio de empresa | U | Pasa | f01b "scenarios 16-18"; lector 409 por empresa | — |
| 17 | Cambio de usuario | U | Pasa | f01b "scenarios 16-18"; barrido de identidades (F01-A) | — |
| 18 | Cambio de instancia | U | Pasa | f01b "scenarios 16-18" | — |
| 19 | Expiración de sesión | U | Pasa | push-recovery "expired session releases the batch"; lector sin sesión → 503 | Sin sesión no hay lectura local (decisión de seguridad) |
| 20 | Cierre y reapertura del navegador | N | Pasa parcial | navegador: salir de la app y volver conserva la cola; arranque en frío sin instancia muestra "Sin conexión" | No se cerró el proceso del navegador; D2 contenido |
| 21 | Persistencia de pendientes | U, N | Pasa | navegador: operación `PENDING` tras recargar, enviada una vez al volver | — |
| 22 | Dos pestañas a la vez | U | Pasa | f01b "scenario 22" (dos conexiones IndexedDB → una operación) | fake-indexeddb, no dos pestañas reales |
| 23 | Actualización de esquema local | U | Pasa | f01b "scenario 23" (base de F01-A → pull completo y barrido) | — |
| 24 | Regresión de Calendario | U, PG | Pasa | 5 archivos de `runly.calendar/lib` + `calendar-event-service` 43/43 (con kiosco); PG "calendar tombstones" | — |
| 25 | Kiosco de Asistencia | U | Pasa | `kiosk-photo-recent` dentro de 43/43; código no modificado | — |

Suites ejecutadas sobre el árbol final:

| Suite | Resultado |
|---|---|
| `packages/offline` | 138/138 |
| `packages/sdk` | 99/99 |
| `packages/ui/src/lib` | 75/75 |
| API sync (`*sync*` incluido commerce-sync-guard) | 58/58 |
| `sync-push-service` | 26/26 |
| PostgreSQL real `scripts/test-sync-postgres.mjs` | 17/17 (5 nuevas F01-B) |
| `apps/desktop/src/lib` | 231/231 |
| Calendario + kiosco + calendar-event-service | 43/43 |
| Navegador `.e2e/f01b-offline-lab.mjs` | 9/9 pasos |
| Commerce canónica `scripts/test-commerce-current-schema.mjs` | **217/217** (la suite creció de 210 por trabajo de otras sesiones) |
| ESLint archivos tocados; `vite build` | Sin errores |

Commerce: F01-B cambió `routes/sync.js` y la estrategia de los manejadores de catálogo (sólo drenan colas antiguas,
ahora con versión). No se tocaron folios, pagos, libro de existencias, invariantes, devoluciones ni contratos
financieros. Por tocar componentes compartidos se corrió la suite canónica completa.

## 8. Mediciones (navegador real, 3 000 contactos, equipo de desarrollo)

| Medida | Valor |
|---|---|
| Login → copia completa de contactos | 8,7 s (incluye 4 s de espera deliberada antes del primer pull) |
| Tamaño de la copia local | ~2,9 MB (JSON de 3 000 registros) |
| Búsqueda local (teclear → fila visible) | 0,80–0,86 s, de los cuales 300 ms son el debounce de la tabla |
| Reconexión → operación confirmada | 5,0 s (incluye arranque de la app) |
| Peticiones a la API en todo el recorrido | 128 (login, pull paginado, pantallas, sondas, push) |
| Sondas mientras está caída | ≤ 1 cada 2 s, backoff hasta 60 s (unidad) |
| PostgreSQL: 10 700 filas | pull en 2 llamadas con reanudación (prueba existente) |

No medido: memoria, apertura aislada de IndexedDB, dispositivos móviles. El lector carga la entidad completa en
cada respuesta (`readAll`): suficiente para miles; con decenas de miles hará falta índice por campo (ver riesgos).

## 9. Cambios concurrentes y bloqueos

- Al iniciar no había cambios ajenos sin commit en los archivos de F01-B (el SDK, bloqueado en F01-A, estaba libre).
- El arnés compartido `.e2e/lib/purchases-stack.mjs` busca el botón antiguo "Acceder al sistema"; el login ahora dice
  "Iniciar sesión". No se modificó (es de otra línea); el laboratorio de F01-B hace su propio login.
- Contenedores `runly-studio-e2e-*` detenidos de noviembre: ajenos, no se tocaron. Los recursos propios (stacks
  desechables, contenedor PG) se eliminaron al terminar cada corrida.
- Sin bloqueos.

## 10. Requisito futuro: identidad comercial permanente en POS

Retención de claves de idempotencia: 30 días (sin cambios). Una venta POS que se reenvíe después de esa ventana no
puede deduplicarse por clave. Requisito para F02/F03: deduplicar ventas por una identidad comercial permanente
(serie de terminal + folio local, ADR-05) con restricción única en base de datos, independiente de la retención de
claves temporales.

## 11. Riesgos residuales y limitaciones

- `updatedAt` es la versión: fiable para escrituras por Prisma (`@updatedAt`); un SQL directo que no lo actualice
  haría invisible un cambio. Todas las rutas de contactos usan Prisma.
- Edición en línea que falla después de enviarse con copia local vieja: puede dar un conflicto conservador
  (falso positivo), nunca una sobrescritura.
- Borrados duros desaparecen del dispositivo en el siguiente pull completo (≤ 24 h).
- Contactos offline no ofrece activar/desactivar, foto, conexiones, adjuntos ni detección de duplicados.
- RH, Catálogo, Ledger y Flotilla sin escritura offline; Ledger y Flotilla sin lectura.
- Lector sin índices por campo (escala de miles, no de decenas de miles).
- Arranque en frío (D2) sigue contenido hasta ADR-04.
- Escenarios 2, 20 y 22 con evidencia parcial (ver tabla).

## 12. Archivos

API: `routes/sync.js`, `services/sync-push-service.js`, `services/sync-service.js`, `services/sync-conflict.js` (nuevo),
`services/contacts-service.js` y pruebas. Offline: `online-detector.js`, `offline-capabilities.js`, `local-reader.js`,
`instance-fetch.js` (nuevos), `offline-transport.js`, `mutation-queue.js`, `sync-engine.js`, `offline-provider.jsx`,
`offline-store.js`, `offline-modules.js`, `identity-wipe.js`, `index.js`, `package.json` (export `./instance-fetch`)
y pruebas. SDK: `index.js` y pruebas. UI: `ConflictResolutionDialog.jsx`, `OfflineDataNotice.jsx` (nuevos),
`SyncStatusPopover.jsx`, `PendingMutationsPanel.jsx`, `lib/sync-status.js`, `RuntimeAdapters.jsx`. Desktop:
`RunlyApp.jsx`, `Topbar.jsx`, `lib/runly.js`, `lib/companyFetch.js`, `ContactFormScreen.jsx` (aviso "Guardado en este
dispositivo").

## 13. Propuesta de siguiente entrega (F01-C)

1. Lector genérico para vistas RME3 (recupera Flotilla y módulos del Builder en lectura) con índices por campo.
2. Escritura offline de RH departamento/puesto con la misma política de versión (sin datos personales).
3. Activar/desactivar contactos offline como operación declarada con conflicto `DELETED` simétrico.
4. Validación en dispositivo móvil real y medición de memoria.
5. Preparar ADR-04 (runtime local y autenticación offline) para cerrar D2 y D1.

## 14. Dictámenes

| Ámbito | Dictamen | Condición |
|---|---|---|
| Motor offline | APTO | — |
| Detección de disponibilidad | APTO | — |
| Lectura offline | APTO CON CONDICIONES | Sólo recursos declarados; escala de miles; requiere sesión iniciada (D2) |
| Escritura offline | APTO CON CONDICIONES | Sólo contactos crear/editar |
| Resolución de conflictos | APTO | — |
| Seguridad | APTO | — |
| Contactos | APTO CON CONDICIONES | Operaciones secundarias online (sección 5) |
| RH (directorio) | APTO CON CONDICIONES | Sólo lectura minimizada; sin validación en navegador |
| Calendario | APTO | Sin regresión |
| Catálogo, Ledger, Flotilla | NO APTO (offline) | Permanecen online; ver sección 5 |
| Inicio de la siguiente entrega de F01 | APTO | — |
| Compatibilidad con apps nativas futuras | APTO CON CONDICIONES | Contratos (`instanceFetch`, capacidades, cola versionada) son independientes del host; falta almacenamiento protegido y auth offline (ADR-04) |
