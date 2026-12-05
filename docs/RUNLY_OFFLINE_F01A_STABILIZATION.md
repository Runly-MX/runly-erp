# Runly Offline F01-A: estabilización de la base offline

Fecha: 2026-12-04. Plan maestro: [RUNLY_OFFLINE_POS_EDGE_MASTER_PLAN.md](RUNLY_OFFLINE_POS_EDGE_MASTER_PLAN.md)
(F00, commit `c798345e3`). ADR-04 y ADR-05 aprobadas por el propietario con las condiciones del
encargo de F01-A; ninguna se implementa aquí.

Esta entrega **no** habilita POS offline, Edge, nuevos folios ni runtime nativo.

## 1. SHA

| Momento | SHA |
|---|---|
| Inicial | `c798345e3038f544b888e2e6560f6a339a138bda` |
| Commit de código F01-A | `71e59b378` (fix(offline): recover stranded sync operations and make server replay atomic) |
| Final | ver commit de este documento |

Trabajo concurrente respetado: la sesión `claude-media-compat` tenía cambios sin commit en
Content Intelligence, instalador y `packages/sdk/src/index.js`. No se tocaron. Por eso la
corrección de D6 (vive en el SDK) quedó para F01-B.

## 2. Defectos D1–D15

| ID | Estado tras F01-A | Detalle |
|---|---|---|
| D1 Ledger SQLite inactivo | **Contenido y documentado** | Causa confirmada (`isBundledDesktop()` falso bajo el host remoto; capacidad SQL no concedida al origen remoto). No se habilitó SQLite remoto. `CLAUDE.md` y `docs/03_core_modules.md` ya no declaran la capacidad. Recuperación: runtime local confiable (ADR-04). |
| D2 Sin arranque en frío | Pendiente F01-B | Sin cambios. |
| D3 Caché de lectura sin consumidor | Pendiente F01-B (decisión por módulo) | Confirmado: `shouldDehydrateQuery: () => false`; sólo Calendario lee `offline_records`. No se reactivó ninguna caché. |
| D4 Clave de Flotilla | **Corregido** | `custom.fleet` retirado de `OFFLINE_MODULES`: ninguna pantalla de Flotilla lee la caché, así que ya no se descarga ni se ofrece offline. Los manejadores de push `custom.fleet` del servidor se conservan para operaciones ya encoladas. |
| D5 Operaciones atascadas en SYNCING | **Corregido y cubierto** | Sección 3. |
| D6 Encolado con `navigator.onLine` | Pendiente F01-B | Vive en `packages/sdk/src/index.js`, con cambios ajenos sin commit al iniciar. |
| D7 Session Vault en claro | **Corregido** | Sección 4. |
| D8 `deviceToken` POS en `localStorage` | Pendiente (F02 / ADR-04) | Requiere almacenamiento nativo protegido. |
| D9 Harness PG congelado | **Diagnosticado; puerta canónica definida** | Sección 6: arnés de esquema completo 210/210; el congelado queda sólo para migraciones. |
| D10 Folio global | Pendiente (ADR-05, aprobada, no implementada) | |
| D11, D12 PIN y token de operador | Pendiente (F02) | |
| D13, D14, D15 | Pendientes (Tracks C/H, F07) | |

Hallazgos nuevos de F01-A (corregidos):

| ID | Defecto | Corrección |
|---|---|---|
| N1 | `/sync/push` aplicaba el cambio y escribía la clave de idempotencia en pasos separados y sin serializar por clave: dos pestañas o un reenvío concurrente aplicaban dos veces; un fallo entre ambos pasos dejaba el cambio sin clave. | Bloqueo consultivo por clave y cambio + registro en una sola transacción. Reproducido en rojo contra el código anterior en PostgreSQL real (2 pruebas fallan) y verde después. |
| N2 | Claves de idempotencia retenidas 72 h: un reenvío posterior podía duplicar. | Retención 30 días; el servidor la anuncia en la respuesta (`dedupeWindowHours`). |
| N3 | Un CREATE confirmado dejaba el registro provisional local (`dirty`) para siempre: el pull nunca lo reemplazaba. | Se borra el provisional al confirmar con el id del servidor. |
| N4 | El barrido de identidades contaba `DONE` como trabajo pendiente: las bases de otras identidades nunca se borraban. | Sólo cuentan estados no confirmados y conflictos sin resolver. |
| N5 | Errores permanentes (permiso, no encontrado) se reintentaban 3 veces y luego quedaban invisibles: `PendingMutationsPanel` no se mostraba en ningún lugar. | Pasan a `FAILED` de inmediato y se listan en el control de sincronización con "Reintentar". |
| N6 | El indicador mostraba "En línea" con check verde aunque hubiera fallos o descargas incompletas; `syncError` nunca se asignaba. | Sección 5. |
| N7 | El script `test` de `@runly/offline` no funcionaba en Windows (`node --test <directorio>`). | Patrón glob. |

## 3. Recuperación de operaciones (P0)

### Causa raíz

`SyncEngine.push` marcaba el lote `SYNCING` antes de enviarlo. Si `fetch` lanzaba (corte de
red, aborto al cerrar sesión, cierre de la app) nada lo devolvía: `getPending` sólo lee
`PENDING`. Además el servidor no garantizaba aplicar una sola vez (N1), así que un reenvío
automático tampoco era seguro antes de esta entrega.

### Modelo de estados (nombres existentes conservados)

| Estado | Significado | Equivalente pedido |
|---|---|---|
| `PENDING` | Esperando; seguro enviar | Pending / Retryable |
| `SYNCING` + `leaseOwner`, `leaseUntil` (90 s), `firstSentAt`, `lastSentAt` | Reclamado por un motor | In-flight |
| `DONE` + `doneAt` (payload borrado; se depura a las 24 h) | Confirmado por el servidor | Acknowledged |
| `FAILED` | Error permanente o reintentos agotados; requiere persona | Attention |
| `CONFLICT` (+ fila en `conflicts`) | Rechazo por versión | Conflict |
| `RECONCILE` (nuevo) | Estuvo en vuelo y su clave es más vieja que lo que el servidor recuerda: reenviar podría duplicar | Reconciliation required |

Reglas:

1. **Reclamo exclusivo**: `claim()` mueve `PENDING → SYNCING` dentro de una transacción de
   IndexedDB (serializada entre pestañas). Dos pestañas nunca envían el mismo elemento a la vez.
2. **Liberación sin gastar reintento**: corte de red, respuesta ilegible, 401/403/408/429 o
   elemento no respondido vuelven a `PENDING` con la **misma** clave.
3. **Recuperación**: al iniciar el proveedor y antes de cada push, `recover()` revisa `SYNCING`
   con arrendamiento vencido (también filas antiguas sin arrendamiento). Si `firstSentAt` está
   dentro del 90 % de la ventana anunciada por el servidor (o 60 h si no la anunció), vuelve a
   `PENDING`; si no, pasa a `RECONCILE`. Nunca toca un arrendamiento vigente de otra pestaña.
4. **Petición con límite**: el fetch por defecto aborta a los 60 s (menos que el arrendamiento).
5. **Nada se borra sin confirmación**: `FAILED`, `CONFLICT` y `RECONCILE` permanecen hasta que
   una persona reintenta (conserva la clave) o descarta (no se ofrece descartar en esta entrega).
6. **Identidad**: `id` e `idempotencyKey` se generan una vez al encolar y no cambian en
   reintentos, recuperaciones ni reintentos manuales.

### Contratos modificados

| Contrato | Cambio | Compatibilidad |
|---|---|---|
| `POST /sync/push` (respuesta) | Añade `dedupeWindowHours` | Aditivo; clientes antiguos lo ignoran. |
| `POST /sync/push` (semántica) | Aplicación atómica y única por clave | Más estricto, mismo formato. |
| `sync_mutation_log.expires_at` | Nuevas filas a 30 días | Sin migración; filas previas conservan 72 h. |
| `@runly/offline` | `MutationQueue.claim/release/recover/markPermanent/getCounts`, `ATTENTION_STATUSES`, store `attentionCount/pullIncomplete/retryMutation`; `usePendingMutations({ statuses, enabled })` | Aditivo. Se retira `SessionVault` (sin consumidores). |
| Dexie | Versión 3 elimina `session_vault` | Una pestaña abierta con la versión anterior recibe `versionchange` y se cierra su conexión; recargar la recupera. |

### Ciclo de vida

| Evento | Comportamiento verificado |
|---|---|
| Logout / cambio de usuario | La base es por instancia+usuario+empresa. El borrado de identidad limpia sólo caché descargada; cola y conflictos se conservan y sólo los envía la misma identidad al volver. |
| Cambio de empresa | Otra base; las operaciones no se mezclan (prueba existente `sync-company-scope` + transporte que rechaza otra empresa). |
| Cambio de instancia | Otra base (la URL de la API forma parte del nombre). |
| Cierre de navegador, reinicio | IndexedDB persiste; recuperación por arrendamiento (prueba de navegador). |
| Expiración de sesión | Sin token no se reclama nada; 401 libera sin gastar reintento. No hay autenticación offline. |
| Actualización de esquema | v3 sólo elimina `session_vault`; prueba de migración conserva cola y conflictos. |
| Limpieza de caché | Barrido borra una base sólo si no tiene trabajo no confirmado. |
| Restauración del almacenamiento | Elementos restaurados en `SYNCING` se recuperan por las mismas reglas; si su clave pudo expirar, `RECONCILE`. |

Separación de datos: caché regenerable (`_query_cache`, `offline_records`, `sync_state`);
credenciales (ninguna en IndexedDB tras v3; Supabase gestiona la suya); operaciones
(`mutation_queue`); conflictos (`conflicts`); conciliación (`RECONCILE`).

## 4. Session Vault (D7)

Consumidores: ninguno. `AuthProvider` sólo llamaba `store`, `update` y `clear`; ningún código
llamaba `load` ni `isExpired`. Se retiró la clase y sus usos. La versión 3 del esquema Dexie
elimina la tabla en cada base al abrirse (la base por defecto la abre el persister al iniciar;
las de otras identidades, el barrido), borrando los tokens guardados sin afectar la sesión activa
de Supabase ni las operaciones pendientes. No se introdujo autenticación offline ni cifrado con
clave guardada junto a los datos.

## 5. Indicador de sincronización

`syncStatusView` (en `packages/ui/src/lib/sync-status.js`) decide un único estado, en orden:
sin conexión, requiere atención (FAILED/CONFLICT/RECONCILE), sincronizando, reintentando
(último push falló), cambios pendientes, descarga incompleta, sincronizado. `lastSyncAt` sólo se
actualiza si el push no falló, no queda nada pendiente y el pull terminó. El popover lista los
elementos que requieren atención con "Reintentar". Sin rediseño general.

## 6. Línea base PostgreSQL de Commerce

Resultado: **210/210 en verde** (exit 0) con `node scripts/test-commerce-current-schema.mjs`.

El arnés levanta un stack Supabase desechable completo (`bootBookingsStack`): todas las
migraciones actuales, triggers SQL en bruto y seed. Las pruebas cubren:

- último artículo vendido a la vez en dos cajas;
- pagos concurrentes;
- reintentos con la misma clave;
- devoluciones;
- apertura y cierre de sesión;
- folios y tickets;
- stock;
- aislamiento entre empresas.

El stack se destruye al terminar (`compose down --volumes`).

Las "30 fallas" reportadas en F00 eran artefactos del laboratorio ligero, que omitía triggers y
migraciones recientes. No eran defectos de Commerce. No se modificaron reglas financieras,
triggers, asserts ni expectativas.

Decisión de procedimiento:

- **Puerta canónica:** `scripts/test-commerce-current-schema.mjs`. Cualquier cambio de
  Commerce (Track C, F01.3 `commerce-core`, ADR-05) debe pasarla completa antes de commit.
- **D9:** `scripts/test-commerce-postgres.mjs` (línea base congelada) sigue fallando: 62 fallas
  contra el código actual, porque su esquema congelado ya no corresponde a las pruebas. Sólo
  sus comprobaciones de preservación de migraciones siguen siendo válidas. En F01-B se reduce a
  esas comprobaciones o se retira. Mientras tanto no cuenta como evidencia de Commerce.

## 7. Pruebas ejecutadas

| Nivel | Prueba | Resultado |
|---|---|---|
| Unidad | `@runly/offline` completo (incluye 9 nuevas de recuperación, 1 de barrido, 1 de migración v3) | 115/115 |
| Unidad | `sync-status` (UI), `sync-push-service`, `sync-service`, `sync-pagination`, `commerce-sync-guard`, `sync-read-permission`, `moduleLauncher` | 62/62 |
| PostgreSQL real | `scripts/test-sync-postgres.mjs` (contenedor desechable) con 3 pruebas nuevas | 12/12 |
| PostgreSQL real, rojo | Mismas pruebas contra el servicio anterior | 10/12: fallan "same key concurrently" y "rollback" (confirma N1) |
| Navegador real | Chromium + IndexedDB real, servidor desechable con deduplicación: corte tras aplicar, cierre de página en vuelo, reapertura, reenvío | 3/3 pasos; servidor aplicó 3 de 3 claves en 4 peticiones (Chromium reintentó por sí mismo un POST tras el reset; absorbido) |
| PostgreSQL real, Commerce | `scripts/test-commerce-current-schema.mjs` (stack Supabase desechable completo) | 210/210 |
| Build | `vite build` del ERP a directorio temporal | OK |
| Lint | ESLint de archivos tocados | OK |

Cobertura de los 12 escenarios exigidos: 1 (`network drop`, navegador), 2 (`engine restart`,
navegador), 3 (`lost response`, PG real y navegador), 4 (claves en todas), 5 (`permanent
rejections`), 6 (`nothing is deleted`, barrido), 7 y 8 (bases por identidad: pruebas existentes
de aislamiento + barrido), 9 (barrido), 10 (migración v3 y barrido conservan conflictos),
11 (`sync-status`), 12 (`two tabs`).

No ejecutado: E2E del ERP autenticado en navegador (los servidores de desarrollo del propietario
no se inician ni detienen por política); host nativo Windows/Android.

## 8. Riesgos residuales y limitaciones

- Contactos, RH y Catálogo siguen usando last-write-wins: una edición offline puede pisar un
  cambio posterior en el servidor (D3/F01-B).
- `RECONCILE` exige criterio humano y no se ofrece "descartar" en la UI; el panel existe pero
  descartar operaciones requiere diseño con `ConfirmDialog` (F01-B).
- Una pestaña con el esquema v2 abierta durante la actualización pierde su conexión offline
  hasta recargar.
- La ventana de 30 días aplica a claves nuevas; una operación en vuelo durante el despliegue usa
  la ventana conservadora de 60 h.
- D6 sigue: con red local pero sin servidor, las escrituras fallan en vez de encolarse.

## 9. Archivos afectados

Código (commit `71e59b378`): `packages/offline/{package.json, src/db.js, identity-wipe.js,
index.js, mutation-queue.js, offline-modules.js, offline-provider.jsx, offline-store.js,
sync-engine.js, use-pending-mutations.js}`, eliminados `session-vault.js` y su prueba; pruebas
`db`, `identity-wipe`, `offline-modules`, nueva `push-recovery`; `packages/ui/src/components/
{PendingMutationsPanel,SyncStatusPopover}.jsx`, nuevo `lib/sync-status.js` y prueba;
`apps/desktop/src/components/Topbar.jsx`, `apps/desktop/src/auth/AuthProvider.jsx`;
`apps/api/src/services/sync-push-service.js`, `apps/api/src/routes/sync.js` y pruebas
`sync-push-service`, `sync-postgres`.

Documentación: este archivo, el plan maestro (anexo F01-A), `CLAUDE.md` y
`docs/03_core_modules.md` (capacidad de Ledger).

## 10. Recomendaciones para F01-B

1. D6: decidir encolado con el detector por sonda (SDK), coordinado con la sesión que edita el SDK.
2. D3 por módulo: para cada uno de Contactos, RH, Catálogo y Calendario, o bien leer
   `offline_records` con prueba de permisos, aislamiento, vigencia y borrado, o dejar de
   descargarlo. No reactivar `shouldDehydrateQuery` globalmente.
3. Acción "Descartar" con `ConfirmDialog` y auditoría para `FAILED/RECONCILE`.
4. D2: shell offline del ERP (service worker) sólo para módulos declarados.
5. Extraer `commerce-core` (F01.3 del plan) una vez la línea base PG esté verde.
6. Declaración `offline` en manifiesto (F01.7) reemplazando `OFFLINE_MODULES` y `ROUTE_MAP`.
7. Retirar o reparar `scripts/test-commerce-postgres.mjs` según la sección 6.

## 11. Preparación de líneas paralelas

| Track | Archivos y contratos | Conflictos con F01 |
|---|---|---|
| H — Hardware | `apps/desktop/src-tauri/src/{windows_device.rs, mobile_host.rs}`, `src-tauri/gen/android/.../BluetoothPrinter.kt`, `capabilities/desktop-remote.json`, `native-host/device-bridge.js`; `runly.inventory/lib/{label-transports,bluetooth-print}.js`, `hooks/useBluetoothPrinting.js`; `runly.pos/retail/hooks/useReceiptPrinting.js`; `apps/api/src/routes/pos/{pos-receipt-documents,pos-receipt-service,pos-kitchen-print-service}.js` (documento `schemaVersion 1`, intentos de impresión); `runly.studio/lib/studio-zpl.js`; `packages/sdk` (`printDataBytes`). | SDK compartido con D6; capacidades del host compartidas con el runtime local (ADR-04). Renderizador ESC/POS debe ser JS puro para reutilizarse offline. |
| C — Commerce Pro | `prisma/schema.prisma` (`CatalogProduct` sin costo, `PosOrderLine` snapshot), nuevas migraciones; `apps/api/src/routes/catalog/*` (export, stock), `apps/api/src/routes/pos/*` (nuevo archivo de reportes), `PosSettings` (branding de ticket), `pos-receipt-documents.js`; `runly.automations` para reportes programados. | Cualquier cambio de Commerce espera la línea base PG; migraciones en secuencia con otras sesiones; `pos-receipt-documents.js` compartido con Track H y Ticket Designer. |
| D — Dominios y acceso | `apps/api/src/services/{website-gateway-service,website-hostname-service,website-content-isolation}.js`, `routes/website/custom-domains-routes.js`, `docs/deployment/custom-domains-https.md`; `apps/api/src/routes/pos/pos-device-{routes,service}.js` (enlace, PIN, token `posop.`); `apps/desktop/src/app/AppEntry.jsx` (ruta `/app/p/pos/:link`); `runly.pos/device/PosDeviceScreen.jsx`; CORS en `apps/api/src/index.js`; `PosSettings.accentColor`. | `AppEntry.jsx` y service worker también los tocará F01-B (D2); D12 (token sin terminal) debe resolverse antes de exponer un dominio de caja. |

## 12. Dictámenes

| Ámbito | Dictamen | Condiciones |
|---|---|---|
| Offline Core | **APTO CON CONDICIONES** | Sin pérdida ni duplicación de operaciones encoladas; D6, D3 y D2 siguen abiertos (F01-B). |
| Commerce PostgreSQL | **APTO** | 210/210 en la puerta canónica; el arnés congelado no cuenta como evidencia (D9). |
| Inicio de F01-B | **APTO** | Coordinar D6 con la sesión que edita `packages/sdk/src/index.js`. |
| Mejoras comerciales del POS (Track C) | **APTO CON CONDICIONES** | Sólo en línea; cada cambio pasa la puerta canónica completa; migraciones en secuencia con otras sesiones; sin tocar folios (ADR-05) ni reglas financieras sin autorización. |
