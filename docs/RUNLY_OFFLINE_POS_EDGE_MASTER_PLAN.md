# Runly Offline, POS, Edge y Apps nativas: plan maestro (F00)

Fecha: 2026-12-04. Estado: **F00 cerrada (auditoría y arquitectura)**. Ninguna funcionalidad
nueva fue implementada. F01 no está autorizada por este documento.

Nombres provisionales: Offline Core 2.0, POS 2.0, Runly Edge, Device Hub, Runly Apps, Ticket
Designer. No se crean módulos ni repositorios nuevos en F00.

Clasificación usada en todo el documento:

- **VERIFICADO (ejecución)**: comprobado ejecutando pruebas o código en esta sesión.
- **VERIFICADO (inspección)**: camino observable en el código actual, sin reproducción.
- **REQUIERE VALIDACIÓN**: no hay evidencia suficiente; no se afirma el resultado.
- **AUSENTE**: no existe código que lo implemente.

---

## 1. Resumen ejecutivo

Runly tiene hoy tres piezas offline distintas y desconectadas entre sí:

1. `@runly/offline` (Dexie/IndexedDB, pull/push, cola de mutaciones, conflictos), diseñado en
   junio de 2026 para Contactos, RH, Flotilla, Calendario, Catálogo y Libro (Ledger).
2. El kiosco de Asistencia (`/app/p/kiosk/:link`), que sí es *offline-first*: service worker
   con shell, roster en IndexedDB, PIN verificado localmente, checadas con UUIDv7 y outbox.
3. El motor transaccional de Commerce/POS (`/pos/v2`), robusto en línea (bloqueos,
   idempotencia persistente, versiones, libro de existencias), con un diario de *reintentos*
   en `localStorage` que **no** es operación offline.

Hallazgos principales:

- **POS no opera sin conexión en ningún sentido.** Cada venta, cobro, apertura o corte es un
  comando del servidor. El diario local sólo recupera respuestas perdidas.
- **Parte del offline histórico quedó inutilizado** por la evolución del host nativo y por
  decisiones posteriores: el SQLite de Ledger no se activa en el host actual (D1), la
  persistencia de consultas está desactivada (D3), el `SessionVault` se escribe pero nunca se
  lee (D7) y Flotilla quedó con una clave de módulo distinta (D4). La afirmación de
  `CLAUDE.md` sobre "Ledger Tier 2.5 offline en Tauri" ya no es cierta en el host remoto.
- **La aplicación ERP no arranca en frío sin internet** (sin service worker de shell; el host
  nativo carga un origen remoto).
- **Las invariantes financieras en línea son sólidas y reutilizables**: 32 pruebas reales sobre
  PostgreSQL (concurrencia de cobros, reintentos con la misma clave, apertura de sesiones,
  devoluciones, asignación por asientos) pasaron en esta sesión.
- **El folio de comprobante es un contador global por empresa** protegido con un bloqueo
  consultivo de PostgreSQL. Es correcto en línea, pero incompatible con offline y con Edge.

Recomendación central: **evolucionar** `@runly/offline` y el motor Commerce, no crear un segundo
sistema. Extraer las reglas puras de Commerce a un paquete compartido, añadir un diario local de
hechos comerciales (ventas, pagos, movimientos de caja) con series de folio por terminal, y
servir la caja desde una **interfaz POS empaquetada localmente en el host nativo** con comandos
tipados (nunca SQL arbitrario desde contenido remoto).

Dictamen para iniciar F01: **APTO CON CONDICIONES** (sección 20).

---

## 2. SHA auditado y entorno

| Dato | Valor |
|---|---|
| SHA inicial | `27df4fccd84c1a0abc59abc258202009e1ef7a0a` (`main`) |
| Árbol de trabajo al iniciar | limpio salvo `apps/content-worker/__pycache__/` (ajeno, no tocado) |
| Sesiones concurrentes | ninguna sobre POS/offline; registro `.git/agent-sessions/claude-f00-offline-pos-edge.md` |
| Node / Prisma | v22.23.3 / 7.8.0 |
| Espacio libre | C: 135 GiB, D: 219 GiB (sin operaciones pesadas) |
| Repos relacionados | `runly-web` y `runly-developer-hub`: sin dependencias para F00 (ver 3.8) |

---

## 3. Estado actual de la plataforma

### 3.1 `@runly/offline` (VERIFICADO inspección + ejecución, 114/114 pruebas)

| Pieza | Archivo | Estado real |
|---|---|---|
| Base Dexie por identidad | `packages/offline/src/db.js`, `offline-scope.js` | Nombre `runly-offline-v2:<api>:<user>:<company>`. Aislamiento por instancia, usuario y empresa correcto. |
| Lista fija de módulos | `offline-modules.js` | `runly.contacts`, `runly.hr`, `custom.fleet`, `runly.calendar`, `runly.catalog`, `runly.ledger`. POS no está. |
| Pull | `sync-engine.js` + `GET /sync/pull` | Paginado con cursor persistido, permisos por entidad (fail-closed) en `apps/api/src/routes/sync.js`. |
| Push | `sync-engine.js` + `POST /sync/push` | Lotes de 50, `idempotencyKey`, estrategia **last-write-wins** para contactos/RH/flotilla; Catálogo pasa por servicio con precondiciones. |
| Cola | `mutation-queue.js`, `offline-transport.js` | Sólo POST/PUT/PATCH de rutas mapeadas a mano. DELETE no se encola por diseño. |
| Conflictos | `use-conflicts.js`, `PendingMutationsPanel.jsx` | Registro y UI de conflictos; sólo se generan en módulos `conflict-ui` (ninguno de los 4 LWW). |
| Detector de conexión | `online-detector.js` | Sonda HEAD a `/health` cada 30 s más eventos del navegador. |
| Borrado por identidad | `identity-wipe.js` | Borra datos de lectura al cerrar sesión; conserva cola y conflictos. Correcto. |
| Session Vault | `session-vault.js` | Guarda access y refresh token **en texto claro**; nunca se lee (D7). |
| Ledger SQLite | `ledger-sqlite.js`, `ledger-sync-adapter.js` | Sólo se activa si `isBundledDesktop()`; falso en el host actual (D1). |

### 3.2 Host nativo (VERIFICADO inspección)

- Windows: Tauri 2.11, instalador NSIS por usuario. `frontendDist` es el *native host shell*
  local (`apps/desktop/native-host/`), que conecta a un **origen remoto** confirmado por el
  usuario. Capacidades activas: `desktop-shell` (local) y `desktop-remote` (`https://*`,
  `local:false`). La capacidad `default.json` con `sql:*` y `store:*` **no está en la lista
  activa** de `tauri.conf.json`.
- El contenido remoto sólo puede invocar comandos enumerados (`host_info`, `host_device`,
  notificaciones, abrir externo). `host_device` en Windows sólo abre páginas de configuración.
- Android: mismo modelo; `host_device` añade permisos, NFC y `bluetooth-print` (SPP, RFCOMM,
  bloques de 512 B). Documentado como "compilado pero no probado con impresora real".
- Ausentes en ambos: actualizador firmado (`tauri-plugin-updater`), arranque automático, modo
  kiosco, impresión RAW/USB/Ethernet, cajón, básculas, intents de lectores industriales.

### 3.3 Service workers y PWA

- `sw-notifications.js`: maneja push; para navegaciones hace `fetch` directo sin caché.
- `sw-kiosk.js`: shell *network-first* y assets *stale-while-revalidate*, sólo en
  `/app/p/kiosk/` y `/app/p/attendance/`. Es el único arranque en frío offline del producto.
- No existe shell offline para `/app/*` ni para `/app/p/pos/:link`.

### 3.4 Autenticación y sesión offline

- Supabase conserva la sesión en almacenamiento web; sin red, el refresh falla y las
  peticiones también. No hay autenticación offline real en el ERP.
- POS por enlace: emparejamiento con código de 6 dígitos aprobado por un administrador,
  `deviceToken` en `localStorage`, PIN de 4–6 dígitos (HMAC con secreto del servidor),
  bloqueo de 5 intentos / 5 min por dispositivo, token de operador `posop.` de **12 h** válido
  sólo en `/pos/v2/*`, revocable por reset del enlace (caché de revocación 30 s). El token se
  guarda en `sessionStorage`: cerrar la ventana obliga a volver a ingresar el PIN, lo que
  requiere red. (`apps/api/src/routes/pos/pos-device-service.js`,
  `apps/desktop/src/modules/runly.pos/device/PosDeviceScreen.jsx`)
- Kiosco de Asistencia: el roster incluye hashes de PIN `p1$<iter>$<salt>$<hash>` (PBKDF2) y el
  dispositivo verifica localmente; el servidor revalida al sincronizar.

### 3.5 Motor Commerce/POS (VERIFICADO inspección + ejecución)

- Rutas: `/pos/v2/*` (contratos C0–C8 de
  `docs/superpowers/specs/2026-11-01-pos-catalog-recovery-master.md`) y alias legados `/pos/*`
  que pasan por el mismo kernel; los escritores legados inseguros devuelven 409
  `CONTRACT_NOT_AVAILABLE`.
- Kernel de comandos (`pos-command-service.js`): `Idempotency-Key` obligatoria (428), hash
  canónico del cuerpo, respuesta persistida en `pos_command` dentro de la misma transacción,
  `pg_advisory_xact_lock` por clave.
- Orden de bloqueos: contenedor (sesión/turno) → orden (`FOR UPDATE`) → existencias (claves
  ordenadas) → contador de comprobantes. CAS adicional sobre `version/paidAmount/status`.
- Existencias: `catalog_stock_balance` por sucursal + bucket `LEGACY_UNALLOCATED`, movimientos
  con `operationKey` único, reconciliación agregado = suma de ubicaciones.
- Folio: `pos_receipt.receipt_number` = máximo + 1 por empresa bajo bloqueo
  `receipt:<companyId>`; `@@unique([companyId, receiptNumber])`.
- Recibo: documento JSON inmutable `schemaVersion: 1` (cabecera, líneas, pagos, totales, aviso
  "Comprobante comercial. No es un CFDI."); intentos de impresión `QUEUED → SUBMITTED|FAILED`
  sin afirmar papel impreso.
- Cliente: `pendingCommands.js` guarda ruta/cuerpo/clave en `localStorage` antes de enviar y
  reintenta con la misma clave. Comentario del propio código: "journal of already requested
  server commands, not an offline sales engine".

### 3.6 Periféricos existentes

| Capacidad | Dónde | Estado |
|---|---|---|
| Impresión por diálogo del navegador | `useReceiptPrinting.js` (iframe sandbox) | Funciona; no silenciosa; sin corte ni cajón. |
| Bluetooth SPP crudo (ZPL/ESC/POS) | Android `BluetoothPrinter.kt`, `useBluetoothPrinting.js` (Inventario) reutilizado por POS | Implementado; sin prueba con hardware real. |
| ZPL | `runly.studio/lib/studio-zpl.js`, etiquetas de Inventario | Generación implementada y probada en unidad; sin impresora real certificada. |
| Escaneo por cámara | `@zxing/browser` en `runly.inventory/components/scan/ScanCamera.jsx` | Implementado en Inventario; no en POS. |
| Escaneo por teclado (HID) | `SellablePanel.jsx` + `GET /pos/v2/scan` | Coincidencia exacta de barcode y luego SKU; sin detector de ráfaga ni prefijo/sufijo configurable. |
| Transporte de red (IP:9100) | `label-transports.js` | Retirado explícitamente ("There is no network (IP) transport"). |

### 3.7 Dominios personalizados (Website)

`website_domain` con `kind=custom`, token de verificación, `dns_target`, estado HTTPS
informativo y conexión Cloudflare opcional (fase 1 implementada). Runly no emite certificados:
quien opera la instancia termina TLS (nginx + Certbot). El gateway resuelve sitio por `Host`.
Fuente: `docs/superpowers/specs/2026-11-14-website-custom-domains-design.md`.

### 3.8 Developer Hub, Runly Web y Atlas

No contienen lógica offline, POS ni host nativo. Relevancia futura: documentación de
capacidades offline para módulos RME3 (`docs/developers/*`, generado hacia runly-web y el Hub)
cuando se exponga una API offline a terceros (no antes de F07). Atlas Web Builder no interviene.

---

## 4. Matriz offline por módulo

Leyenda: **S** sí, **P** parcial, **N** no. "Arranque frío" = abrir la app sin red.
"Persiste" = tras cerrar la app / tras reiniciar el equipo (IndexedDB y SQLite sobreviven a
ambos; `sessionStorage` y memoria no). Windows/Android se refieren al host nativo actual.

Columnas comunes a **todas** las filas (no se repiten): arranque en frío **N** (sin shell
offline, salvo kiosco de Asistencia); autenticación offline **N**; al expirar la sesión sin red
la UI conserva el último estado en memoria y las peticiones fallan; al volver la red Supabase
refresca o exige login.

| Módulo | Lectura offline | Escritura offline | Persiste | Sync posterior | Conflictos | Win / Android | Evidencia y limitaciones |
|---|---|---|---|---|---|---|---|
| runly.core, identity, company, files, notifications, activity | N | N | — | — | — | N / N | Sin adaptador. Bloqueados por la guarda de navegación offline. |
| runly.contacts | P (sólo caché en memoria de la sesión) | P (cola POST/PATCH) | Cola S; lectura N | S push+pull | LWW, sin conflicto | P / P | `offline_records` se descarga pero ninguna pantalla lo lee; persistencia de consultas desactivada (D3). |
| runly.hr (departamentos, puestos, empleados) | P | P | Cola S; lectura N | S | LWW | P / P | Igual que contactos. |
| runly.fleet | N | N (la guarda bloquea) | — | Datos se descargan como `custom.fleet` | LWW | N / N | Clave distinta (D4): descarga inútil. |
| runly.calendar | S (calendarios propios y eventos en `offline_records`) | N (mutaciones no mapeadas en `ROUTE_MAP`) | S | S pull | — | S / S | Calendarios compartidos no se cachean. |
| runly.catalog | P (memoria) | P (productos, categorías) | Cola S; lectura N | S, con precondiciones | Rechazo por precondición | P / P | POS no lo usa offline. |
| runly.ledger | N en host actual | N | — | Adaptador SQLite inactivo | — | N / N | D1. En navegador nunca tuvo SQLite. |
| runly.pos | N | N (sólo recuperación de respuestas perdidas) | Diario de reintentos en `localStorage` | Reintento con misma clave | Servidor autoritativo | N / N | Ver sección 5. |
| runly.attendance (kiosco y llave de teléfono) | S | S (checadas, selfies) | S | S outbox | Revalidación servidor | S (web) / S (web) | Único offline-first certificable hoy; pruebas en `kiosk/lib`. |
| runly.inventory, purchases, projects, notes, chat, calls, documents, lms, ticketing, bookings, studio, canvas, website, growth, pfm, automations | N | N | — | — | — | N / N | Sin adaptador. `runly.notes` usa caché propia en algunos flujos públicos, no offline. |
| Módulos RME3 personalizados | N | N | — | — | — | N / N | No hay contrato offline para terceros. |

Distinción estricta pedida:

1. **Caché de lectura**: calendario (persistente); contactos/RH/catálogo sólo en memoria.
2. **Recuperación de peticiones interrumpidas**: POS (`pendingCommands.js`) y kiosco.
3. **Mutaciones offline**: contactos, RH, catálogo (cola), kiosco (checadas).
4. **Operación transaccional autónoma**: sólo el kiosco, y en un dominio sin dinero. Ningún
   módulo financiero.

---

## 5. Matriz funcional de POS

| Área | Estado | Evidencia | Observaciones |
|---|---|---|---|
| Sucursales (`PosOutlet`, modos RETAIL/RESTAURANT/HYBRID) | S | `schema.prisma` 3391 | — |
| Cajas y terminales | S | `PosTerminal` | — |
| Dispositivos vinculados por enlace | S | `pos-device-service.js` | Un dispositivo por enlace; reset/revocación. |
| Cajeros y PIN | S (online) | `PosOperatorPin` | PIN único por empresa = identidad; ver amenazas. |
| Sesiones de caja (apertura/cierre/esperado) | S | C8; prueba PG "serializes session opening..." pasó | Índice único parcial OPEN por terminal. |
| Movimientos de efectivo | S | `cashMovement` | Motivo obligatorio. |
| Cortes y entregas de mesero | S | `closeShift`, WAITER_DELIVERY | Corte histórico inmutable. |
| Órdenes con versión | S | C2 | — |
| Pagos (efectivo con cambio, tarjeta/transferencia declarada) | S | Prueba PG "100 due / 200 tendered" pasó | Sin adquirente bancario (correcto; no simular). |
| Descuentos por línea autorizados | S | `pos.discounts.apply` | Sin descuentos por orden, promociones ni listas de precios. |
| Devoluciones parciales/totales | S | Pruebas PG de devolución pasaron | Requieren servidor; sin devolución offline. |
| Comprobantes y reimpresión como copia | S | `pos-receipt-*` | Folio global por empresa (D10). |
| Catálogo vendible, variantes, barcode/SKU, paginación 501+ | S | C1 | Prueba PG de 501 productos falló en mi laboratorio por triggers ausentes (sección 16). |
| Precios e impuestos (incluido/excluido, snapshot) | S | Prueba PG "freezes included/excluded tax" pasó | Sin precios de mayoreo ni por sucursal. |
| Existencias por sucursal y libro | S | C5 | Stock entero: no hay granel/báscula. |
| Restaurante: mesas sin plano, comandero, asientos, KDS | S | Fase 4; pruebas PG de asientos y KDS pasaron | Reservaciones y citas integradas con Bookings. |
| Impresión | P | Navegador + Bluetooth Android | Sin ESC/POS nativo en Windows, sin corte, sin cajón. |
| Acceso independiente (`/app/p/pos/:link`) | S (online) | `AppEntry.jsx:206` | Sin shell offline. |
| Personalización (color de acento) | P | `PosSettings.accentColor` | Sin logo ni plantillas de ticket. |
| Reportes de ventas | AUSENTE | sin rutas ni pantallas | Sólo listados de órdenes y sesiones. |
| Costos y margen | AUSENTE | `CatalogProduct` sin costo | Imposible calcular utilidad. |
| Edge instalable en Windows (F03-E) | P (laboratorio) | `apps/edge-dist`, `edge-install-lab.mjs` 11/11 | Instalador NSIS por usuario sin firma; PostgreSQL 18 propio; sin modo servicio. |
| Centro de administración del Edge (F03-E) | P | `edge-admin.html`, `edge-admin-center-lab.mjs` 6/6 | Siete áreas; respaldos, estado y diagnóstico vía host. |
| Respaldos y restauración nativos (F03-E) | P (laboratorio) | I6, U1, R1 | Respaldo verificado antes de actualizar; restauración por asistente. |

Rutas legadas y duplicación: `/pos/*` comparte kernel con `/pos/v2/*` (no hay doble lógica
financiera); `/catalog/sellables` y `/pos/v2/sellables` son proyecciones del mismo servicio. No
se encontró una segunda implementación de cobro. Reglas que no pueden omitirse: idempotencia,
versión de orden, orden de bloqueos, stock por libro con `operationKey`, snapshot de precios e
impuestos, moneda única por orden, corte inmutable, devolución como documento.

**Concurrencia entre cajas.** En línea: VERIFICADO (ejecución) para cobros concurrentes, mismo
intento repetido, edición contra cobro, apertura simultánea de sesión, cierre contra cobro,
entregas de mesero y devoluciones concurrentes. La venta simultánea de la última unidad desde
dos cajas tiene prueba, pero en esta sesión **REQUIERE VALIDACIÓN** (ver 16). Offline: no aplica
hoy porque no existe venta offline; el diseño debe resolverlo (sección 9).

---

## 6. Brechas comerciales (frente a SICAR/Eleventa) y módulo responsable

| Función | Estado | Módulo responsable propuesto | Fase |
|---|---|---|---|
| Ventas generales, por hora/día/semana/mes/año, comparativos | AUSENTE | POS (consultas sobre `pos_order`/`pos_payment`) | F05 |
| Por producto, categoría, SKU | AUSENTE | POS sobre líneas snapshot | F05 |
| Por línea y marca | AUSENTE (no hay campo marca/línea) | Catálogo (atributos) + POS (reporte) | F05 |
| Por cajero, caja, sucursal | AUSENTE (datos sí existen) | POS | F05 |
| Utilidad, margen, costos históricos | AUSENTE (sin costo) | Catálogo (costo vigente) + snapshot de costo en línea POS; Compras alimenta costo | F05 |
| Formas de pago, cortes, diferencias | P (por sesión) | POS | F05 |
| Cancelaciones, devoluciones, descuentos | P (datos sí) | POS | F05 |
| Mermas | AUSENTE en Catálogo (Inventario de activos es otro dominio) | Catálogo (movimiento `WASTE`) | F05 |
| Rotación, alertas de existencias | AUSENTE | Catálogo | F05 |
| Precios de mayoreo, promociones, paquetes | AUSENTE | Catálogo (listas y reglas) + motor de precios compartido | F05 |
| Cotizaciones, apartados, crédito a clientes | AUSENTE | POS + Contactos; crédito requiere cuentas por cobrar (no hay Finanzas desde 2026-05-28) | posterior a F05, con spec |
| Fidelización, puntos, monederos | AUSENTE | Módulo propio futuro sobre Contactos | fuera del programa inicial |
| Importación y exportación | P (Catálogo exporta movimientos XLSX/PDF) | Catálogo/POS | F05 |
| Reportes programados | AUSENTE | Automatizaciones existentes (`runly.automations`) disparando exportes | F05 |

No duplicar: Inventario (`runly.inventory`) gestiona activos físicos y no participa en ventas;
Ledger es finanzas personales/grupales, no contabilidad de empresa. Ninguno debe recibir lógica
de POS.

---

## 7. Riesgos técnicos y defectos detectados

| ID | Prioridad | Defecto o riesgo | Evidencia |
|---|---|---|---|
| D1 | P1 | SQLite de Ledger inactivo en el host actual: `isTauriAvailable` = `isBundledDesktop()` es falso con `__RUNLY_NATIVE_HOST__`, y la capacidad SQL no está activa ni concedida al origen remoto. Capacidad documentada como existente. | `packages/core/src/native-runtime.js:17`, `tauri.conf.json`, `capabilities/` |
| D2 | P1 | Sin arranque en frío offline del ERP ni de la caja por enlace. | `public/sw-notifications.js`, alcance de `sw-kiosk.js` |
| D3 | P1 | `shouldDehydrateQuery: () => false`: contactos/RH/catálogo no conservan lectura tras recargar; `offline_records` se descarga y no se consume (gasto y superficie de datos sin beneficio). | `apps/desktop/src/app/AppEntry.jsx:152-160` |
| D4 | P2 | Flotilla: `custom.fleet` en sync y lista offline, `runly.fleet` en el manifiesto; la guarda bloquea el módulo y el pull sigue descargando. | `offline-modules.js`, `core-modules.js:640` |
| D5 | P1 | Mutaciones quedan en `SYNCING` para siempre si `fetch` lanza (corte de red) o la app se cierra durante el push: `getPending` sólo lee `PENDING` y nada restablece `SYNCING`. Pérdida silenciosa de escritura. | `sync-engine.js` push, `mutation-queue.js` |
| D6 | P2 | El SDK decide encolar con `navigator.onLine`, no con el detector por sonda: con Wi-Fi sin servidor, la escritura falla en vez de encolarse. | `packages/sdk/src/index.js:107` |
| D7 | P1 | `SessionVault` guarda access/refresh token en texto claro y ningún código lo lee. | `AuthProvider.jsx` (sólo `store/update/clear`) |
| D8 | P2 | `deviceToken` de POS en `localStorage` en claro; cualquier script del mismo origen lo lee. | `PosDeviceScreen.jsx:25` |
| D9 | P2 | `scripts/test-commerce-postgres.mjs` falla 62/210 en el código actual por esquema base congelado (falta `pos_settings.accent_color`); el gate PG de Commerce no es fiable salvo con `test-commerce-current-schema.mjs`. | log de esta sesión |
| D10 | P1 (diseño) | Folio global por empresa con bloqueo consultivo: punto de serialización único entre todas las cajas e incompatible con emisión offline/Edge. | `pos-recovery-store.js` `receipt()` |
| D11 | P2 | PIN de 4 dígitos con bloqueo sólo por dispositivo (5 intentos / 5 min): ~2 900 intentos/día por enlace; varios enlaces paralelizan. "Ese PIN ya lo usa otra persona" revela PINs ajenos al administrador que asigna. | `pos-device-service.js` |
| D12 | REQUIERE VALIDACIÓN | El token de operador lleva el enlace (`l`) pero los comandos no verifican que la terminal usada sea la del enlace. | `verifyOperatorToken` devuelve sólo usuario y empresa |
| D13 | P2 | Existencias enteras: no se pueden vender productos a granel con báscula. | `CatalogProduct.stock Int` |
| D14 | P2 | El host Windows no puede imprimir silencioso ni abrir cajón. | `windows_device.rs` |
| D15 | P1 (distribución) | Sin actualizador firmado ni rollback en Tauri; las actualizaciones nativas dependen de reinstalar. | `Cargo.toml` |
| D16 | P1 (distribución) | Instalador del Edge sin firma y sin modo servicio de Windows; DPAPI ligado a la cuenta que instala, sin prueba entre cuentas ni TPM. | `docs/RUNLY_EDGE_F03E_RELEASE_CANDIDATE.md` §6, §8 |
| D17 | P1 (privacidad) | B3-19 / S8: WebView2 inactivo intenta contactar `config.edge.skype.com` y `edge.microsoft.com`; los argumentos de endurecimiento lo eliminan en sonda, pero la caja no los usa. | `webview2-egress-probe.mjs`, RC §7 |

Riesgos de programa: reconstruir el ERP en lugar de extraer reglas (P0 de alcance), duplicar
reglas financieras en Rust y JS (P0), habilitar SQL al contenido remoto (P0 de seguridad).

---

## 8. Arquitectura propuesta

### 8.1 Vista general

```mermaid
flowchart LR
  subgraph Device[Dispositivo de caja]
    UI[POS UI empaquetada localmente] --> CC[commerce-core puro]
    CC --> LS[(LocalStore: diario + proyecciones)]
    UI --> DH[Device Hub: comandos nativos tipados]
  end
  subgraph Branch[Sucursal opcional]
    EDGE[Runly Edge: commerce-core + SQLite + API /pos/v2 parcial]
  end
  subgraph Cloud[Instancia Runly]
    API[/pos/v2 y /sync/] --> PG[(PostgreSQL)]
  end
  LS <-- outbox de hechos / pull de catálogo --> EDGE
  LS <-- modo sin Edge --> API
  EDGE <-- outbox / pull --> API
```

### 8.2 Offline Core 2.0 (evolución de `@runly/offline`)

Dos canales separados, porque tienen garantías distintas:

| Canal | Uso | Garantía | Reutiliza |
|---|---|---|---|
| **Réplica de lectura** | catálogos, maestros, configuración | eventual, descartable, por identidad+empresa | `sync-engine` pull, `offline_records`, borrado por identidad |
| **Diario de hechos** (nuevo) | ventas, pagos, movimientos de caja, checadas | append-only, nunca descartable, idempotente, firmado por dispositivo | patrón del kiosco (UUIDv7, outbox, revalidación servidor) y `pos_command` |

La cola de mutaciones genérica (LWW) sigue existiendo para maestros no financieros; no se usa
para dinero.

Componentes:

- **LocalStore** (interfaz única con `transaction(fn)`, `append(fact)`, `project(...)`) con dos
  adaptadores: IndexedDB (Dexie, navegador/PWA) y SQLite nativo (host, mediante comandos
  tipados en Rust con una operación `commit(batch)` atómica). Nunca se expone SQL.
- **Declaración por manifiesto**: `offline: { read: ['product', ...], facts: ['pos.sale', ...],
  coldStart: true, maxOfflineDays: 30 }`. Sustituye la lista fija `OFFLINE_MODULES` y
  `ROUTE_MAP`. El servidor sigue siendo fail-closed (`SYNC_PERMISSION_BASE`).
- **Identidad de dispositivo**: par de claves generado en el dispositivo; clave pública
  registrada al emparejar; cada lote del outbox se firma. Revocación por servidor.
- **Cifrado local**: clave de datos aleatoria envuelta con DPAPI (Windows) o Android Keystore
  mediante comandos del host; en navegador, WebCrypto no extraíble en IndexedDB (protección
  menor, declarada).
- **Migraciones locales** versionadas por `schemaVersion` del LocalStore; nunca destructivas
  con hechos sin sincronizar.
- **Observabilidad**: contador de hechos pendientes, antigüedad del hecho más viejo, último
  pull exitoso, versión del catálogo local; enviado como heartbeat al reconectar.
- **Backups**: exportación cifrada del diario a archivo (USB) desde el host; restauración sólo
  en el mismo dispositivo o con autorización de administrador.

### 8.3 `commerce-core`: compartir invariantes sin duplicarlas

Extraer de `apps/api/src/routes/pos/pos-contracts.js` y servicios hermanos las funciones puras
(redondeo, `lineTotals`, impuestos incluido/excluido, descuentos, cambio, esperado de caja,
cotización de devolución, derivación de estados de ticket) a un paquete JS sin Prisma, usado por
API, dispositivo y Edge. Persistencia y bloqueos siguen en cada anfitrión. Esto evita tres
implementaciones financieras incompatibles. No se reescribe en Rust.

### 8.4 POS autónomo

Recorrido offline soportado (objetivo de certificación: **30 días sin conexión** tras el
aprovisionamiento):

| Operación | Offline individual | Regla |
|---|---|---|
| Arranque en frío | S | UI local en el host; en navegador sólo con shell SW (sin certificar 30 días). |
| PIN local y cambio de cajero | S | Verificador por operador cifrado con clave del dispositivo; política de vigencia (sección 11). |
| Abrir/cerrar caja, movimientos | S | Sesión creada localmente con UUIDv7; corte local inmutable; el servidor lo acepta como hecho. |
| Buscar, escanear, carrito persistente | S | Réplica de vendibles e índices locales; carrito en LocalStore. |
| Venta y pago en efectivo | S | Hecho `pos.sale` con folio de serie local. |
| Tarjeta/transferencia | P | Sólo "pago externo declarado" con referencia; jamás autorización simulada. Terminal bancaria integrada: estado `PENDING_EXTERNAL` hasta confirmación. |
| Descuentos | P | Hasta límite configurado por rol; por encima exige PIN de supervisor local. |
| Devoluciones | P | Sólo de ventas presentes en el diario local de esa caja/Edge, mismas formas de pago, con límite; el resto queda "pendiente de servidor". |
| Existencias locales | S (proyección) | Descuento local informativo; autoridad final en servidor (sección 9). |
| Impresión inmediata | S | Device Hub + render local del documento. |
| Historial, cortes, reportes locales | S | Sobre el diario local. |
| Apagón | S | Cada hecho se confirma en disco antes de imprimir; recuperación al reiniciar. |
| Sincronización posterior | S | Outbox idempotente firmado; conciliación de rechazos. |

**Modo local permanente** (sin nube obligatoria): Edge como autoridad única y definitiva de la
sucursal, con licencia offline y respaldo local. Viable sólo después de F03; requiere decisión
comercial y de soporte (actualizaciones, respaldos, recuperación ante pérdida del equipo).

### 8.5 Runly Edge

Servicio de sucursal que **habla el mismo contrato `/pos/v2`** (subconjunto) para que los
clientes sólo cambien `baseUrl`. Autoridad sobre el estado compartido de la sucursal (órdenes de
mesa abiertas, comandas, KDS, series de folio delegadas) mientras la nube no está disponible.

Modos y autoridad:

| Dato | Cloud | Offline individual | Edge híbrido | Local permanente |
|---|---|---|---|---|
| Catálogo, precios, permisos | Nube | Réplica (sólo lectura) | Réplica en Edge | Edge |
| Venta emitida | Nube | Dispositivo (hecho) | Edge | Edge |
| Folio | Serie de terminal | Serie de terminal | Serie de terminal vía Edge | Serie de terminal |
| Orden de mesa compartida | Nube | No disponible (sólo local a esa caja) | Edge | Edge |
| Existencia definitiva | Nube | Nube (conciliación) | Nube (Edge proyecta) | Edge |
| Corte | Nube | Dispositivo, sellado | Edge | Edge |

Split-brain: un único Edge activo por sucursal mediante **arrendamiento con época** emitido por
la nube; la promoción de un segundo Edge es manual e incrementa la época; los hechos de una
época vieja se aceptan como hechos (no se pierden ventas) pero se marcan para conciliación. Si un
dispositivo pierde a Edge, pasa a offline individual: sólo ventas de mostrador propias; no
modifica órdenes de mesa ajenas.

### 8.6 Device Hub

Capa única en el host (Rust) con acciones enumeradas, como `host_device`:

- `printer.list/test/print(raw|document)`: Windows spooler RAW (USB con driver), TCP 9100
  (Ethernet), Bluetooth SPP (Android existente). ESC/POS para 58/80 mm, ZPL/TSPL reutilizando
  el generador de Studio.
- `drawer.open`: pulso ESC/POS por la impresora.
- `scanner`: HID como teclado en JS (detector de ráfaga, sufijo Enter, prefijo opcional);
  Android intents de fabricante (Zebra DataWedge, Honeywell, Sunmi) sólo tras prueba física.
- `scale.read`: serie/USB-serie con protocolos configurables (requiere stock decimal, D13).
- `display.customer`: segunda ventana del host.
- Administrador de periféricos por terminal: asignación, diagnóstico, impresión de prueba,
  registro de última prueba exitosa. Ningún dispositivo se marca compatible sin prueba física.

### 8.7 Ticket Designer

- Plantilla declarativa (bloques: logo, texto con campos, tabla de líneas, impuestos, pagos, QR,
  código de barras, separador, mensaje, política de devolución) sobre el documento de recibo
  `schemaVersion: 1` existente.
- Renderizadores puros compartidos: ESC/POS (58/80 mm, imagen de logo rasterizada), HTML
  (navegador/vista previa), texto. Ejecutables offline.
- Plantillas por empresa y sucursal, versionadas e inmutables; el recibo guarda
  `templateVersionId`, y la reimpresión usa la misma versión.
- Reutilizar de Studio sólo generadores (QR, código de barras, ZPL); no su editor gráfico.
- El ticket comercial no es CFDI; el CFDI queda fuera del programa (requiere PAC).

### 8.8 Runly Apps

Recomendación: **runtime común con perfiles de aplicación** (alternativa C con elementos de B):

- Un solo binario firmado de Tauri con perfiles `erp`, `pos`, `inventory`, `attendance`,
  `ledger` y un launcher. Accesos directos de Windows con argumento de perfil; en Android,
  `activity-alias` con icono propio por app en el mismo APK.
- El perfil `pos` carga una **UI POS empaquetada localmente** (capacidad `local: true` con
  comandos POS tipados), arranca en kiosco opcional y autoarranque; el perfil `erp` mantiene el
  modelo remoto actual.
- Actualizaciones: `tauri-plugin-updater` con firma, canal y rollback a la versión previa; la UI
  POS local viaja con el binario y debe ser compatible con N y N-1 del contrato `/pos/v2`.
- Instaladores separados por app sólo si el mercado lo exige; comparten el mismo código.

### 8.9 Dominios para apps

Extender `website_domain` (o tabla hermana) con `kind=app` y `app=pos|inventory|attendance`.
El gateway resuelve `Host` → shell restringido que sólo monta las rutas de esa app (por ejemplo
`/app/p/pos/:link`). El token de operador ya está limitado a `/pos/v2/*`; se añade restricción
por `Origin` y cookies *host-only*. CORS con lista explícita; CSP propia del shell; TLS lo
termina el operador como en Website. Un dominio de POS nunca sirve el ERP completo.

---

## 9. Integridad de ventas y sincronización

Contrato de hecho comercial (borrador):

```json
{
  "factId": "<uuidv7 generado en dispositivo>",
  "kind": "pos.sale",
  "deviceId": "<dispositivo>",
  "seriesId": "<serie de la terminal>",
  "sequence": 1842,
  "epoch": 3,
  "operatorId": "<usuario>",
  "occurredAt": "2026-12-04T18:22:05.120-06:00",
  "catalogVersion": "<versión de réplica usada>",
  "payload": { "order": {}, "lines": [], "payments": [], "receiptDocument": {} },
  "prevHash": "<hash del hecho anterior de la serie>",
  "signature": "<firma del dispositivo>"
}
```

Garantías:

| Garantía | Mecanismo |
|---|---|
| Una venta no se duplica | `factId` único y `(seriesId, sequence)` único en servidor; reenvío devuelve la respuesta original (mismo patrón que `pos_command`). |
| Una venta confirmada no desaparece | Escrita en disco local antes de imprimir; el servidor nunca rechaza un hecho válido, lo acepta y, si viola una regla, lo pasa a conciliación. |
| Pago contado una vez | Pagos dentro del hecho de venta; movimientos de caja con `operationKey` derivado de `factId`. |
| Folios inmutables | Serie por terminal, cadena de hashes; huecos detectables y reportados. |
| Stock trazable | Cada línea genera un movimiento con `operationKey = factId:line`; offline puede dejar saldo negativo marcado `CONCILIATION_REQUIRED`, nunca silencioso. En línea se mantiene el rechazo estricto actual. |
| Cortes no modificados | Corte local sellado (hash) y transmitido como hecho; el servidor no lo recalcula, registra diferencias. |
| Devoluciones verificables | Referencia obligatoria a `factId` o `orderId` original; límite acumulado validado en el autor (dispositivo/Edge) y revalidado en servidor. |
| Rechazos a conciliación | Bandeja de conciliación por empresa: precio fuera de tolerancia, operador revocado, producto deshabilitado, stock negativo, serie con hueco. |
| Estado visible | Cada venta muestra "Confirmada en esta caja", "Confirmada en sucursal (Edge)" o "Sincronizada". |

Venta simultánea de la última unidad offline: se acepta en ambas cajas (no se puede impedir sin
coordinación) y genera conciliación; Edge sí puede impedirla dentro de la sucursal. Devoluciones
concurrentes de la misma venta en dos cajas sin Edge: se limita la devolución offline a ventas
del propio diario, de modo que sólo la caja emisora puede devolver sin red.

---

## 10. Alternativas evaluadas

### 10.1 Almacenamiento local de la caja (decisión de alto impacto)

| Opción | Pros | Contras | Veredicto |
|---|---|---|---|
| A. Conceder `sql:*` al origen remoto | Mínimo cambio | Rompe el límite de confianza documentado: cualquier XSS o módulo remoto obtiene SQL local | **Rechazada** |
| B. UI POS empaquetada localmente + comandos tipados en Rust (SQLite) | Arranque en frío real, cifrado nativo, límite de confianza claro | Requiere publicar versión del host para cambios de UI POS; compatibilidad N/N-1 | **Recomendada** |
| C. Sólo IndexedDB en la página remota con SW | Sin cambios nativos; sirve en navegador | Navegador puede desalojar datos; sin cifrado fuerte; no certificable a 30 días | Complemento para navegador, sin certificación |
| D. Proceso local (sidecar) con API HTTP en localhost | Reutiliza JS del servidor | Superficie de red local, más procesos, autenticación localhost | Reservada para Edge |

### 10.2 Runly Edge

| Alternativa | Complejidad | CPU/RAM | Instalación | Win/Linux | Concurrencia | Reutilización | Veredicto |
|---|---|---|---|---|---|---|---|
| Servicio ligero Node + SQLite (`node:sqlite` o binding existente) con `commerce-core` | Media | ~80–150 MB | Instalador o servicio | Sí/Sí | Un escritor, suficiente para 2–15 cajas | Alta (mismo contrato `/pos/v2`) | **Recomendada** |
| Adaptar la API completa de Runly | Alta | >1 GB con Postgres/Supabase | Docker | Linux principalmente | Alta | Total pero arrastra todo el ERP | Rechazada (reconstrucción) |
| Servicio especializado con PostgreSQL | Alta | ~300–500 MB | Postgres local | Sí/Sí | Alta | Media | Para sucursales grandes, más adelante |
| Embebido en la app nativa (rol "caja principal") | Media | bajo | Ninguna extra | Sí/No práctico en Android | Depende de que esa caja esté encendida | Alta si es JS; baja si se reescribe en Rust | Variante de despliegue de la primera opción |

Las cifras de CPU/RAM son estimaciones a medir en F03; no están verificadas.

### 10.3 Runly Apps

| Alternativa | Veredicto |
|---|---|
| A. Instaladores independientes | Posible después; hoy multiplica builds y firmas |
| B. Runtime común con apps instalables | Base de la recomendación |
| C. Launcher con accesos directos independientes | **Recomendada junto con B** |
| D. Apps generadas desde base compartida | Útil sólo si se requieren identidades de tienda distintas |
| Migrar fuera de Tauri | Sin evidencia que lo justifique |

---

## 11. Decisiones arquitectónicas (ADR resumidas)

| ADR | Decisión | Justificación |
|---|---|---|
| ADR-01 | Evolucionar `@runly/offline`; no crear un segundo sistema | Aislamiento por identidad, pull paginado y permisos fail-closed ya probados (114 pruebas). |
| ADR-02 | Separar réplica de lectura y diario de hechos | El dinero no puede usar LWW ni colas descartables. |
| ADR-03 | `commerce-core` puro compartido | Una sola implementación de cálculo para API, caja y Edge. |
| ADR-04 | UI POS local + comandos tipados; nunca SQL remoto | Límite de confianza del host (`desktop-remote` sin SQL). |
| ADR-05 | Series de folio por terminal también en línea | Elimina el contador global (D10) y unifica online/offline. Folios históricos se conservan como serie legada. |
| ADR-06 | El servidor acepta hechos válidos y concilia; no los rechaza | Una venta cobrada no puede desaparecer. |
| ADR-07 | Edge habla `/pos/v2`; un Edge activo por época | Reuso de cliente y prevención de split-brain. |
| ADR-08 | Autorización offline acotada por política | Vigencia máxima offline por dispositivo (p. ej. 30 días), por operador (p. ej. 7 días sin revalidar) y límites de descuento/devolución configurables. |
| ADR-09 | PIN offline como desbloqueo de credencial local, no como secreto compartido | Un PIN de 4–6 dígitos no resiste fuerza bruta offline; el verificador se cifra con clave envuelta por el sistema operativo y se limita por intentos en el host. Mejora el modelo del kiosco. |
| ADR-10 | Offline para RME3: sólo lectura declarada, tras F02 | Nunca hechos financieros ni almacenamiento arbitrario para terceros. |

---

## 12. Modelo de amenazas

| Activo | Amenaza | Mitigación propuesta |
|---|---|---|
| Diario de ventas local | Cajero borra o altera ventas | Cadena de hashes por serie, firma de dispositivo, huecos reportados, corte sellado. |
| Efectivo | Ventas no registradas, devoluciones falsas | Devolución offline sólo del diario propio, límites, PIN de supervisor, auditoría al sincronizar. |
| PIN de operador | Fuerza bruta offline de verificadores | Verificador cifrado con clave del SO; throttling en el host; PIN de 6 dígitos recomendado; no reutilizar el modelo de hash distribuido del kiosco para dinero. |
| Token de dispositivo | Robo desde `localStorage` (D8) | En el host, almacenamiento nativo protegido; en navegador, alcance mínimo y revocación. |
| Tokens de sesión | Vault en claro (D7) | Eliminar el vault no usado o cifrarlo. |
| Equipo robado | Lectura de catálogo y ventas | Cifrado en reposo con clave envuelta; revocación remota; borrado al revocar en la siguiente conexión. |
| Contenido remoto comprometido | Acceso a SQL/FS local | UI POS local; capacidad remota sin SQL ni FS (vigente). |
| Módulo RME3 | Leer datos offline de otros módulos | Sin API offline para terceros hasta ADR-10; aislamiento por módulo. |
| Red local | Suplantar a Edge | TLS con certificado emparejado (pinning) entre Edge y dispositivos; emparejamiento aprobado por administrador. |
| Edge duplicado | Split-brain | Arrendamiento con época (ADR-07). |
| Dominio de app | Acceso al ERP completo | Shell restringido por `Host`, token limitado por ruta y `Origin`. |
| Reloj del dispositivo | Fechas manipuladas | Se guarda reloj del dispositivo y monotónico; el servidor registra hora de recepción y desviación. |

---

## 13. Contratos preliminares

- `POST /pos/v2/devices/:id/facts` (lote firmado, idempotente por `factId`) →
  `{ data: { accepted: [...], duplicated: [...], conciliation: [...] } }`.
- `GET /pos/v2/devices/:id/replica?since=<cursor>` → catálogo vendible, impuestos, métodos de
  pago, operadores con verificadores cifrados para ese dispositivo, plantillas de ticket,
  política offline. Paginado como `/sync/pull`.
- `POST /pos/v2/devices/:id/series` → reserva o confirma la serie de folio de la terminal.
- `POST /pos/v2/edge/lease` → `{ epoch, expiresAt }` para el Edge de una sucursal.
- Manifiesto: `offline: { read, facts, coldStart, maxOfflineDays }` validado por
  `@runly/module-engine` y servido en `/runtime/modules`.
- Comandos del host (Rust, enumerados): `local_store_open`, `local_store_commit`,
  `local_store_query(namedQuery, params)`, `device_key_sign`, `printer_*`, `drawer_open`.

Todos son borradores para F01/F02; no existen hoy.

---

## 14. Estrategia de migración

1. Corregir D1–D8 sin cambiar contratos (F01).
2. Añadir series de folio con `seriesId` nullable: folios existentes quedan en serie `LEGACY`
   por empresa; nuevos comprobantes usan serie de terminal tras activar por empresa. Migración
   aditiva; no se reescriben recibos.
3. Introducir `commerce-core` moviendo funciones sin cambiar resultados (pruebas de caracterización
   antes del movimiento).
4. Diario de hechos y endpoint de ingestión detrás de bandera por empresa.
5. UI POS local publicada con el host; el modo remoto actual sigue disponible como respaldo.
6. Edge como producto opcional; ninguna sucursal lo requiere.

Nunca editar migraciones aplicadas; nunca `UPDATE` masivo por conjetura (regla vigente de
Commerce).

---

## 15. Estrategia de distribución

- Windows: NSIS por usuario (actual) + actualizador firmado con rollback; perfil POS con acceso
  directo propio, autoarranque y kiosco opcionales.
- Android: APK universal con `activity-alias` por app; perfil POS con modo kiosco
  (`startLockTask`) cuando el dispositivo lo permita.
- Destino de publicación vigente: GitHub Releases de `Runly-MX/runly-erp` (AGENTS.md).
- Compatibilidad: instalaciones actuales siguen en modo remoto; el perfil POS local se activa
  por emparejamiento.

---

## 16. Estrategia de pruebas y resultados de esta sesión

### 16.1 Ejecutado en F00

| Prueba | Resultado |
|---|---|
| `node --test` dentro de `packages/offline` (script `test` del paquete) | **114/114** pasan (`node --test <directorio>` falla en Windows; usar el script del paquete). |
| Unidad POS/Catálogo/sync/guardas (39 archivos) | **196/196** pasan; 5 suites PostgreSQL omitidas sin URL. |
| `scripts/test-commerce-postgres.mjs` (contenedor desechable propio) | **Falla**: 141 pass, 62 fail; causa = esquema base congelado (D9). Migraciones aditivas sí pasan sus 7 verificaciones. |
| Suites PG de Commerce sobre esquema actual (`migrate diff` del `schema.prisma` vigente, contenedor tmpfs propio, script desechable en scratchpad) | **32 pass, 30 fail**. Fallos explicados por triggers/funciones SQL de migraciones ausentes en ese método (`RECONCILIATION_REQUIRED` al no inicializar saldos), no por defectos del producto. |

Pruebas reales de concurrencia que **pasaron** en PostgreSQL: reintentos simultáneos del mismo
pago devuelven un único documento; intentos distintos no sobrecobran ni compiten con edición de
línea; apertura de sesión, cierre contra cobro y entregas de mesero serializadas; devoluciones
independientes serializadas; asignación por asientos sin doble cobro; reversión completa ante
fallo de auditoría; aislamiento empresa/sucursal/estación.

### 16.2 No ejecutado (con motivo)

| Prueba | Motivo |
|---|---|
| Última unidad entre dos cajas, catálogo 501+, impresión PG | Requieren `scripts/test-commerce-current-schema.mjs` (Supabase desechable completo); omitido por peso. Condición de F01. |
| Arranque sin conexión, persistencia tras reinicio, expiración de sesión en navegador real | Sin laboratorio de navegador en F00; conclusiones por inspección. |
| Host nativo Windows/Android, Bluetooth real, escáneres | Sin hardware. |
| Cambio de usuario/instancia en vivo | Cubierto por pruebas de unidad de `identity-wipe` y `sync-company-scope`; sin E2E. |
| `user-isolation.integration.test.js` | Requiere base desechable de aislamiento; no se creó. |

### 16.3 Estrategia del programa

- Unidad: `commerce-core` con vectores dorados compartidos por API, caja y Edge.
- PG real: `test-commerce-current-schema.mjs` como gate obligatorio de cualquier cambio de
  Commerce; reparar o retirar el harness congelado (D9).
- Offline: pruebas con `fake-indexeddb` y SQLite real del host; simulador de reloj para 30 días.
- Caos: corte de energía durante commit (matar proceso), corte de red durante push, reenvío
  duplicado, serie con hueco, Edge doble.
- Certificación F08: 30 días simulados + 72 h reales sin red en Windows y Android, con hardware
  listado y probado.

---

## 17. Dependencias entre fases y paralelismo

| Fase | Contenido | Depende de | Paralelo con |
|---|---|---|---|
| F00 | Auditoría y arquitectura | — | — |
| F01 | Offline Core 2.0 | F00 | F04a, F05a, F06a |
| F02 | POS offline individual | F01 | F04b, F05b |
| F03 | Runly Edge | F02 | F05, F06 |
| F04 | Device Hub (a: ESC/POS y Windows; b: Android, básculas, pantallas) | F00 | F01, F02 |
| F05 | POS Commercial Pro (a: costos y reportes online; b: Ticket Designer) | a: F00; b: F04a | F01–F03 |
| F06 | POS independiente y dominios (a: dominio y shell restringido online; b: modo kiosco) | a: F00; b: F07 | F01–F03 |
| F07 | Runly Apps y distribución | F02 (UI POS local) | F03 |
| F08 | Certificación comercial | todas | — |

Ruta crítica: F01 → F02 → F03 → F08. F04a y F05a no tocan offline y pueden empezar ya.

---

## 18. Criterios de aceptación del programa

1. Una caja aprovisionada arranca y vende 30 días sin red, en Windows y Android, sin pérdida ni
   duplicado de ventas, verificado con el simulador y con 72 h reales.
2. Todas las ventas offline se sincronizan con estado visible y conciliación explícita.
3. Ninguna regla financiera existe en dos implementaciones.
4. Ningún contenido remoto obtiene SQL, archivos ni ejecución nativa.
5. Folios únicos, inmutables y auditables por serie.
6. Hardware declarado compatible sólo con prueba física registrada.
7. Tiempos medidos en equipo de gama baja (4 GB RAM, CPU de 2 núcleos): arranque POS < 3 s,
   búsqueda < 100 ms con 20 000 SKU, escaneo a línea < 150 ms, venta confirmada localmente
   < 200 ms, envío a impresora < 1 s. Son objetivos; ninguno está medido hoy.

---

## 19. Propuesta detallada de F01 (Offline Core 2.0)

Entregas pequeñas, verificables y recuperables; cada una con commit propio.

| Entrega | Alcance | Verificación |
|---|---|---|
| F01.0 | Restaurar gate PG de Commerce: correr `test-commerce-current-schema.mjs`, reparar o retirar el harness congelado (D9) | Suite verde documentada |
| F01.1 | Correcciones del offline actual: D5 (restablecer `SYNCING` huérfanos al iniciar y ante error de red), D6 (usar el detector), D4 (clave de flotilla), D7 (retirar vault no usado o cifrarlo) | Pruebas de unidad nuevas por defecto |
| F01.2 | Decidir D1/D3: retirar la descarga de módulos sin consumidor o reactivar lectura persistente desde `offline_records`; corregir `CLAUDE.md` sobre Ledger | Matriz de la sección 4 actualizada con evidencia |
| F01.3 | Paquete `commerce-core` con funciones puras extraídas y pruebas de caracterización (sin cambio de resultados) | 196 unidad + PG actual verdes |
| F01.4 | Interfaz `LocalStore` + adaptador IndexedDB + diario de hechos genérico (append, outbox, idempotencia, `SYNCING` recuperable) | Pruebas con `fake-indexeddb`, corte simulado |
| F01.5 | Spike desechable: UI local en el host con comando `local_store_commit` en Rust sobre SQLite, sin exponer SQL; medir arranque | Informe con mediciones; código del spike no se integra sin aprobación |
| F01.6 | Identidad de dispositivo (clave, registro al emparejar, firma de lotes) y envoltura de clave con DPAPI/Keystore | Pruebas Rust + unidad |
| F01.7 | Declaración `offline` en manifiesto validada por `module-engine`, reemplazando listas fijas | Pruebas de manifiesto |
| F01.8 | Endpoint de ingestión de hechos detrás de bandera, con conciliación mínima | PG real |

Fuera de F01: venta offline completa (F02), Edge (F03), hardware (F04).

---

## 20. Informe de cierre

**Capacidades existentes verificadas:** aislamiento offline por instancia/usuario/empresa; pull
paginado con permisos fail-closed; cola de mutaciones con idempotencia; kiosco de Asistencia
offline-first; kernel Commerce con idempotencia persistente, versiones, bloqueos y libro de
existencias por sucursal; devoluciones y cortes auditados; emparejamiento de cajas con PIN;
impresión por navegador; Bluetooth SPP en Android (sin hardware probado).

**Parcialmente implementadas:** lectura offline (sólo calendario persistente); escritura offline
(contactos, RH, catálogo con LWW o precondiciones); impresión (sin ESC/POS nativo, corte ni
cajón); escaneo (HID básico y cámara sólo en Inventario).

**Ausentes:** venta offline, arranque en frío del ERP/caja, autenticación offline, series de
folio por terminal, Edge, Device Hub, Ticket Designer, reportes comerciales, costos, granel,
actualizador firmado, apps por perfil, dominios de app.

**Infraestructura reutilizable:** `@runly/offline` (scope, pull, wipe, detector), patrón del
kiosco, kernel `pos_command`, `catalog-commerce-stock`, documento de recibo `schemaVersion 1`,
`host_device` enumerado, `BluetoothPrinter.kt`, generador ZPL de Studio, `@zxing/browser`,
infraestructura de dominios de Website.

**Defectos:** D1–D15 (sección 7).

**Riesgos:**
- P0: duplicar reglas financieras; habilitar SQL al contenido remoto; ampliar el alcance a una
  reconstrucción del ERP.
- P1: D1, D2, D3, D5, D7, D10, D15.
- P2: D4, D6, D8, D9, D11, D13, D14; D12 por validar.

**Resultados de pruebas:** 114/114 offline; 196/196 unidad Commerce/sync; PG actual 32 pass con
30 fallos atribuidos al método del laboratorio; harness congelado 62 fallos por deriva (D9).

**Decisiones recomendadas:** ADR-01 a ADR-10; en particular ADR-04 (UI POS local con comandos
tipados) y ADR-05 (series de folio por terminal).

**Archivos creados:** este documento. Sin cambios de código. Script de diagnóstico y logs sólo en
el scratchpad de la sesión (no versionados).

**Limitaciones:** sin pruebas en navegador real, sin hardware, sin el stack Supabase desechable
completo; estimaciones de recursos de Edge no medidas.

**Bloqueos:** ninguno para F01. Decisión pendiente del propietario: ADR-04 (perfil POS empaquetado
localmente en el host), por su impacto en el ciclo de publicación.

**Fases paralelas:** F04a (ESC/POS y Windows), F05a (costos y reportes en línea), F06a (dominio
de app online) pueden avanzar junto a F01.

**Estado para iniciar F01: APTO CON CONDICIONES.**
1. Aprobación del propietario de ADR-04 y ADR-05.
2. F01.0 (gate PG actual verde) antes de cualquier cambio en Commerce.
3. F01.1 antes de ampliar el offline existente, porque D5 puede perder escrituras hoy.

## 21. Anexo F01-A (2026-12-04): estabilización ejecutada

Las secciones 1 a 20 se conservan tal como se cerraron en F00. Este anexo sólo registra lo que
cambió después. El detalle está en
[RUNLY_OFFLINE_F01A_STABILIZATION.md](RUNLY_OFFLINE_F01A_STABILIZATION.md).

- Condiciones de inicio de F01:
  - 1 cumplida: ADR-04 y ADR-05 aprobadas con condiciones, ninguna implementada.
  - 2 cumplida: gate PG actual verde, Commerce 210/210 en el arnés de esquema completo.
  - 3 cumplida: D5 corregido.
- Defectos corregidos:
  - D4: Flotilla fuera de `OFFLINE_MODULES`.
  - D5: leases, recuperación y `RECONCILE`.
  - D7: Session Vault retirado y purgado por la migración v3 de Dexie.
- Defectos documentados:
  - D1: capacidad de Ledger retirada de `CLAUDE.md` y `docs/03_core_modules.md`.
  - D9: puerta canónica `scripts/test-commerce-current-schema.mjs`.
- Hallazgos nuevos N1–N7, todos corregidos. El más grave, N1: `/sync/push` no era atómico ni
  serializado por clave. Se reprodujo en rojo en PostgreSQL real.
- Pendientes para F01-B: D2, D3 (decisión por módulo), D6 (SDK compartido con otra sesión),
  acción "Descartar" y retiro o reducción del arnés congelado.
- La sección 16 queda corregida en un punto: las 30 fallas de Commerce eran del laboratorio
  ligero, no de Commerce.

## 22. Anexo F01-B (2026-12-04): recuperación de módulos, conectividad y conflictos

Las secciones 1 a 21 se conservan. Detalle en
[RUNLY_OFFLINE_F01B_MODULE_RECOVERY.md](RUNLY_OFFLINE_F01B_MODULE_RECOVERY.md).

- Nomenclatura: el encargo llama "D2" a los conflictos; en este registro son **D16**. D2 sigue siendo el arranque
  en frío.
- D6 corregido: el SDK encola según la sonda a la instancia (online / degraded / unreachable / offline), nunca por
  `navigator.onLine`; rechazos de permiso, validación o negocio nunca se encolan.
- D3 corregido para recursos declarados: `instanceFetch` + lector local con cobertura, antigüedad y completitud
  (contactos, directorio de RH, calendario). Una copia vacía o parcial nunca se presenta como completa.
- D16 corregido: versión y valores base por operación; aplicar, fusionar campos disjuntos (sólo contactos) o
  conflicto `CHANGED` / `DELETED` / `NO_BASE`; resolución autorizada sin "forzar".
- D2 contenido: sin instancia no se arranca el shell; requiere ADR-04.
- `OFFLINE_MODULES` se deriva del contrato de capacidades. Catálogo y Ledger salen; RH pasa a sólo lectura con
  campos sensibles omitidos; Flotilla sigue fuera.
- Hallazgos N8–N13 corregidos. Los más graves: N11 (actualización perdida entre dos ediciones offline
  concurrentes, reproducida en PostgreSQL real) y N12 (React Query pausaba todas las consultas y mutaciones sin
  conexión, así que ni la lectura local ni la cola se ejecutaban desde la UI; encontrado en navegador real).
- Commerce canónica 217/217; folios, pagos, existencias y devoluciones sin cambios.
- Requisito futuro: deduplicar ventas POS por identidad comercial permanente, no por la retención de 30 días.
- Siguiente entrega propuesta (F01-C): lector genérico RME3 con índices, escritura offline de catálogos de RH,
  activar/desactivar contactos offline, validación en móvil, preparación de ADR-04.

## 23. Anexo F01-C (2026-12-05): identidad local, seguridad y base del runtime nativo

Las secciones 1 a 22 se conservan. Detalle en
[RUNLY_OFFLINE_F01C_LOCAL_IDENTITY.md](RUNLY_OFFLINE_F01C_LOCAL_IDENTITY.md).

- Identidad local separada en cinco piezas: usuario en la nube, dispositivo (Ed25519), concesión offline firmada
  por la instancia, operador local (PIN) y autoridad local `device.recover`. Un JWT vencido nunca autoriza offline.
- Aprovisionamiento con autorización de administrador (`identity.devices.*`), prueba de posesión de la clave,
  idempotencia por solicitud, renovación con serie monótona, revocación, rotación por endoso y aviso de respaldo
  restaurado (`staleSerial`).
- Modos ONLINE_ONLY y OFFLINE_AUTHORIZED con vigencias de 24h, 7d, 15d y 30d; LOCAL_PERMANENT queda para Edge.
  Al vencer nunca se borran pendientes; sincronizar siempre está permitido.
- ADR-04 validado en un crate aislado (`apps/local-runtime`, debug):
  - comandos acotados, ACL sólo local, origen verificado y CSP sólo IPC;
  - DPAPI por propósito, PIN con PBKDF2 + pimienta y bloqueo persistente, auditoría con cadena HMAC.
  - Arranque en frío demostrado en el binario real: 11 de 11 pasos y 22 de 22 comprobaciones.
  - No reemplaza el host actual. **D2 sigue abierto** en ERP y POS.
- Versionado: `contact.row_version` gestionado por triggers sustituye a `updatedAt` como versión offline de
  contactos.
- Creaciones con resultado desconocido: se reconcilian de forma exacta con una clave de idempotencia y quedan
  marcadas "Sin confirmar".
- Lector local: caché invalidado entre pestañas y detalle por clave. A 50 000 registros, las lecturas repetidas
  pasan de unos 600 ms a entre 6 y 60 ms.
- §19 en navegador real: LAN sin internet, dos pestañas, cierre total, 390x844 y memoria, 6 de 6.
- Commerce canónica 217/217. Android NO APTO (sin implementación). RH y activar/desactivar contactos siguen en
  línea, con motivo.
- Siguiente entrega propuesta (F01-D): host nativo con UI empaquetada, bóveda TPM/Keystore, persistencia
  estructurada local, UI de dispositivos y catálogo POS de sólo lectura.

## 24. Anexo F01-D (2026-12-05): runtime nativo, almacenamiento y base transaccional

Detalle y dictámenes en `docs/RUNLY_OFFLINE_F01D_NATIVE_RUNTIME.md`. Resumen: la clave de firma offline ya no se almacena por defecto en `instance_config` (falla cerrado sin `RUNLY_OFFLINE_SIGNING_KEY`); `apps/local-runtime` incluye store SQLite WAL con cargas selladas, journal inmutable, outbox, sincronización incremental, migraciones versionadas, respaldos y shell; laboratorio nativo 19/19 con 3 000 y 50 000 ítems. Pendiente: Android (bloqueado, ruta documentada), prueba DPAPI entre cuentas (requiere elevación), ADR-05 de folios, cifrado de página no adoptado. F01-E no se ha iniciado.

## 25. Anexo F01-E (2026-12-05): SDK local, integración real de Catálogo y preparación de POS

Detalle y dictámenes en `docs/RUNLY_OFFLINE_F01E_SDK_INTEGRATION.md`. Resumen: endpoint real `GET /offline-devices/sync/catalog` autenticado por prueba de posesión del dispositivo, proyección versionada por sucursal reutilizando el DTO de venta, almacén local con estados DOWNLOADING/COMPLETE/INCOMPLETE y verificación por manifiesto (incluye eliminaciones duras de producto y variante); compilación `runly.pos` sin operaciones; Local SDK con lista cerrada de comandos; registro por recurso, clasificación de datos y contratos de folios (ADR-05), snapshots y envoltura comercial; pantalla de dispositivos offline. Laboratorio real 25/25 (hasta 100 000 productos, 30 días simulados), Commerce 217/217, migraciones de F01-C validadas en base propia. Pendiente: Android, prueba DPAPI entre cuentas, endpoint y tablas de ADR-05, código de emparejamiento, retiro de claves de confianza. F02 no se ha iniciado.

## 26. Anexo F02-A (2026-12-05): fundación comercial, series de folios e integridad transaccional

Detalle y dictámenes en `docs/RUNLY_POS_F02A_COMMERCIAL_FOUNDATION.md`. Resumen: ADR-05 implementado en PostgreSQL (migración aditiva `20270128000000_pos_commercial_foundation`: series por terminal, arrendamientos de rangos con restricción de exclusión, identidad comercial permanente) y en el runtime (migración local 003: series, rangos, folios emitidos inmutables, identidad), emisión de folio atómica con el journal, bloqueo tras restauración hasta un arrendamiento nuevo, aritmética monetaria exacta con vectores compartidos JS/Rust, activación atómica de catálogo por etapas, contratos v2 (envoltura, veredictos, existencias por cupo, unidades, retiro de confianza). No se habilitan ventas offline. Android sigue NO APTO.

## 27. Anexo F02-B (2026-12-05): motor de venta local, cupos de existencias y espacio de trabajo POS

Detalle y dictámenes en `docs/RUNLY_POS_F02B_LOCAL_SALES_ENGINE.md`. Resumen: arrendamiento de folios firmado por el dispositivo e idempotente, cupos de existencias por terminal con autoridad central (lo asignado deja de ser vendible en línea), carritos sellados con reservas, revisión obligatoria ante cambios de catálogo, descuentos con autoridad y supervisor, venta preparada para cobro con hash verificable (sin cobro, folio, comprobante ni consumo de stock), panel de administración y espacio de trabajo POS con escáner HID. Revocación aplicada de inmediato ante HTTP 410. Retiro de claves en Rust con paridad JS, sin cablear. Android sigue NO APTO.

## 28. Anexo F02-C (2026-12-06): cobro offline en efectivo, sesiones de caja y confirmación atómica

Detalle y dictámenes en `docs/RUNLY_POS_F02C_PAYMENTS_CASH_SESSIONS.md`. Resumen: la terminal Windows (binario POS de laboratorio) abre caja sin conexión, cobra en efectivo con cambio exacto y confirma en una sola transacción SQLite folio, identidad comercial, venta, pago, consumo de cupo, movimiento de efectivo, comprobante sellado (`runly.receipt-snapshot/v1`, "No es un CFDI"), journal (envoltura v2) y outbox; intento de cobro persistente e idempotente; cobro interrumpido con resolución explícita; movimientos con supervisor, arqueo visible o ciego, corte con incidencias; expiración permite solo cerrar; revocación conserva todo y marca la caja para conciliación. Una sola autoridad por terminal: el servidor rechaza sesiones en línea en terminales con serie de dispositivo. Tarjeta y transferencia deshabilitadas sin conexión; devoluciones deshabilitadas. Las operaciones comerciales quedan PENDIENTES y fuera del `/sync/push` genérico hasta F02-E: una venta confirmada localmente no está consolidada en el servidor. Laboratorio integrado 30/30 con el binario real (abortos reales antes y después del commit, release sin conexión); laboratorio HTTPS release no realizado (no se relajó TLS). Cobro offline NO habilitado en producción. Android sigue NO APTO. Siguiente: F02-D (comprobantes y efectos posteriores al commit), solo cuando se autorice.

## 29. Anexo F02-D (2026-12-06): comprobantes offline, impresión local, historial documental y recuperación

Detalle y dictámenes en `docs/RUNLY_POS_F02D_RECEIPTS_PRINTING.md`. Resumen: un solo motor de representación (JS de referencia y port Rust fijados por 22 vectores) para 58/80 mm, HTML, texto, GDI y ESC/POS de referencia; perfil de comprobante versionado por empresa con logotipo PNG validado en servidor y dispositivo, aplicado solo a documentos nuevos; snapshot `runly.receipt-snapshot/v2` y cierre `runly.cash-close/v2`; folio de serie como identificador principal (el número anterior como "Ref. anterior" en el servidor). En el dispositivo: impresora por terminal, impresión silenciosa por el spooler de Windows (nunca un diálogo), cola persistente con la intención AUTO dentro de la transacción de la venta y el envío después del commit, UNKNOWN tras una interrupción sin reintento automático, confirmación de papel solo humana, reimpresión como copia sin efectos comerciales, historial keyset con filtros, documento de corte, exportación PDF/HTML. Laboratorio integrado 21/21 con el binario real e impresora virtual "Microsoft Print to PDF" (aborto real tras el envío); rendimiento release sin cambio apreciable de mediana frente a F02-C. Ninguna impresora física certificada (compatibilidad física NO APTO); laboratorio HTTPS release no realizado; `notes-storage-gate` sigue bloqueando la distribución del instalador. Devoluciones siguen bloqueadas (requisitos F02-E2 escritos). Cobro offline NO habilitado en producción. Android sigue NO APTO. Siguiente: F02-E (sincronización comercial, con prioridad en la recuperación de terminales revocadas), solo cuando se autorice.

## 30. Anexo F02-E (2026-12-06): sincronización comercial, conciliación y recuperación de terminales revocadas

Detalle y dictámenes en `docs/RUNLY_POS_F02E_COMMERCIAL_SYNCHRONIZATION.md`. Resumen:

- **Recepción.** La instancia recibe las operaciones comerciales offline en una bandeja duradera con identidad permanente por operación y responde con acuses firmados (Ed25519). Las ventas, pagos, movimientos y cortes se importan una sola vez: se conservan folios, precios históricos y la hora de cobro, el origen queda como `OFFLINE_DEVICE`, el cupo y las existencias no se descuentan dos veces, y la importación comparte con el POS en línea el bloqueo de número de orden. Lo que no puede aplicarse queda en conciliación con motivo revisable.
- **Revocación y recuperación.** Hay tres tipos de revocación (administrativa, extravío, compromiso). La recuperación supervisada usa un paquete cifrado y firmado, entregado por red o como archivo en el ERP, que se aplica una sola vez.
- **Centro de conciliación** en Dispositivos, con reintento, aceptación revisada, rechazo y nota.
- **Verificación.**
  - Laboratorio integrado de 28 pasos más aislamiento entre empresas: OK.
  - Banco: 10 000 ventas en ~6 min (23-28 op/s), sin degradar la venta en línea.
  - Simulación de 30 días: OK.
  - Regresiones en verde.
- **Pendiente.** Laboratorio HTTPS release (condición de F02-F), migración en la base de desarrollo, prueba con dos binarios simultáneos y la causa del aumento de latencia offline en release (111-135 ms frente a 82 ms). Las devoluciones (F02-E2) solo están diseñadas. `notes-storage-gate` sigue siendo bloqueo de distribución.

## 31. Anexo F02-E2 (2026-12-06): devoluciones offline, reembolsos y compensación comercial

Detalle y dictámenes en `docs/RUNLY_POS_F02E2_RETURNS_REFUNDS.md`. Resumen:

- **Devoluciones en la caja.** La caja que vendió devuelve en efectivo, sin conexión, de forma parcial, total o sucesiva. Usa límites acumulados persistentes y dinero exacto compartido entre JS y Rust. Exige política firmada y supervisor. Cada devolución tiene folio propio y un comprobante que no es CFDI. Solo la mercancía revendible vuelve al inventario, y el cupo local nunca se recarga.
- **Autoridad exclusiva.** La instancia rechaza la devolución en línea mientras la caja tenga la autoridad. La autoridad pasa a la instancia solo por una liberación registrada en el diario o por una transferencia auditada de una caja revocada.
- **Importación central.** Recalcula cada importe y espera a la venta y a las devoluciones previas. Registra `REFUND_OUT` y el comprobante con el folio del dispositivo. Lo inconsistente va a conciliación.
- **Verificación.**
  - Laboratorio con dos cajas Windows simultáneas: OK.
  - Devolución en release: p95 39 ms, con el PIN del supervisor.
  - ERP en stack desechable completo con roles reales y navegador: 15/15.
  - PostgreSQL: 27/27. Volumen 100/1000 y mes simulado con devoluciones: OK. Regresiones en verde.
- **Pendiente.** Laboratorio HTTPS release, migración en la base de desarrollo y en staging, e impresora física. No está habilitado en producción. `notes-storage-gate` sigue siendo bloqueo de distribución. F02-F no se inició.

## 32. Anexo F02-F (2026-12-07): candidata Windows, integración y preparación para producción

Detalle, hashes y dictámenes en `docs/RUNLY_POS_F02F_WINDOWS_RELEASE_CANDIDATE.md`. Resumen:

- **Aplicación Runly POS.**
  - Producto (`mx.runly.pos`) y laboratorio (`mx.runly.pos.lab`) separados en compilación, identificador y UI.
  - Asistente de vinculación en la propia caja, diagnóstico saneado, instalador NSIS por usuario cuya desinstalación nunca borra datos.
  - Candidata `0.9.0-rc.1` sin firmar.
- **HTTPS release.** Binario release de laboratorio con una CA de laboratorio: certificados inválidos rechazados y el flujo completo por HTTPS. El binario de producto rechaza la CA de laboratorio e ignora la carpeta de datos de laboratorio.
- **Instalación.** Instalación, actualización interrumpida y completa con caja abierta y pendientes, desinstalación y reinstalación: los datos se conservan siempre.
- **Instancia.**
  - Migraciones verificadas en stacks desechables (instalación limpia, actualización con datos, interrupción y recuperación).
  - Guardia de compatibilidad: 503 `SCHEMA_INCOMPATIBLE` y aviso en el ERP.
  - Las pruebas `notes-storage-gate` y `api-entrypoint` estaban desactualizadas, no eran defectos: se cerró ese bloqueo.
- **Aislamiento.** Los laboratorios release usan carpetas propias por corrida; la carpeta `f02c-lab` ajena no se tocó.
- **Dictámenes.**
  - Candidata de laboratorio: APTO.
  - Staging y piloto controlado: APTO CON CONDICIONES.
  - Producción y distribución pública: NO APTO (firma Authenticode, retirada de claves comprometidas, clave de recuperación separada, SQLite parcheado, DPAPI entre cuentas, días naturales de piloto).
- **No hecho.** Sin push, despliegue ni publicación. Las migraciones no se aplicaron a la base compartida ni a staging. Venta offline no habilitada en producción. F03 no se inició.

## 33. Anexo F03-A (2026-12-07): base de Edge, autoridad local y LAN segura

Detalle, evidencia y dictámenes en `docs/RUNLY_EDGE_F03A_LOCAL_AUTHORITY_FOUNDATION.md`. Resumen:

- **Bloqueos compartidos cerrados.**
  - SQLite 3.54+ (RUSTSEC-2026-0459).
  - Retirada de claves comprometidas con autoridad de recuperación separada, cascada y versiones monótonas (`runly.trust-update/v2`).
  - Migraciones LF reproducibles y guardia ante migraciones fallidas a medias.
  - F8 intermitente.
  - Desinstalación tras cierre forzado.
- **ADR-F03A-01.**
  - Edge = perfil reducido del backend existente (Node/Hono + Prisma + PostgreSQL, sin servicios Supabase).
  - Sirve a las cajas el mismo protocolo que la central. Sin tercer motor comercial.
- **Edge en este momento.**
  - Identidad firmada (modo permanente), clave raíz en custodia separada y CA local fijada por huella en la caja.
  - Aprovisionamiento acotado a empresa y sucursal, catálogo compartido, cambio de precio auditado, revocación y administración mínima.
  - Folios, cupos, consolidación de ventas y devoluciones responden 409 `EDGE_AUTHORITY_NOT_IMPLEMENTED`.
- **Evidencia.**
  - `verify-edge-service` 13/13.
  - `edge-lab` (20 escenarios): dos procesos Runly POS independientes, en un solo equipo por loopback; no es una LAN física.
- **Dictámenes.**
  - Arquitectura, SQLite, retirada de confianza, migraciones, aprovisionamiento, catálogo y aislamiento: APTO.
  - LAN (falta red física), custodia (sin DPAPI/TPM en el Edge), contratos F03-B/C/D y rendimiento (sin mini-PC): APTO CON CONDICIONES.
  - Edge en producción: NO APTO.
- **Siguiente.** F03-B (autoridad comercial compartida). No se inició.

## 34. Anexo F03-B (2026-12-07): autoridad comercial compartida, entrega PARCIAL

Detalle en `docs/RUNLY_EDGE_F03B_SHARED_COMMERCIAL_AUTHORITY.md`.

- **Hecho (servidor).**
  - El Edge permanente reutiliza el importador comercial de F02-E/E2 con `sharedStock`: sin cupos, consumo del ledger en la misma transacción, última unidad resuelta por el ledger, devoluciones entre cajas con conteo vivo, folios por caja.
  - El híbrido sigue bloqueado sin delegación completa.
  - `verify-edge-commerce` 19/19 contra un Edge real y PostgreSQL desechable, con cajas sintéticas por loopback.
- **No hecho.**
  - Runtime Rust en modo Edge (confirmar al acuse, sin cupos locales, devolución desde otra caja, estado, caída del Edge), impresión y administración bajo Edge, reverificación de los laboratorios Windows.
  - El criterio de dos cajas Windows reales **no se cumple**; F03-C no debe iniciarse hasta cerrarlo (F03-B2).


## 35. Anexo F03-B3 (2026-12-08): devoluciones entre cajas, espacio Edge y cierre comercial

Detalle en `docs/RUNLY_EDGE_F03B3_COMMERCIAL_INTEGRATION_CLOSEOUT.md` y la decisión
en `docs/ADR_F03B3_DURABLE_COMMERCIAL_EVENTS.md`.

- **Hecho.**
  - Devolución entre cajas nativa (migración SQLite 10 aditiva de intención y resultado, sin ventas autónomas ficticias), confirmada solo por el acuse firmado del Edge, desde la UI real y con comprobante.
  - Eventos duraderos `pos_commerce_event` con origen y generación de autoridad en la misma transacción.
  - Historial, inventario compartido, panel de confirmaciones con incidencias supervisadas y administración local en navegador.
  - Dos binarios Windows por loopback: 44/45 escenarios. Regresiones y migraciones completas en verde.
- **Abierto.**
  - B3-19: conexión TLS exterior de WebView2 no atribuida.
  - Devolución con Edge detenido y revocación durante una devolución pendiente.
  - Red física.
- **Dictámenes.**
  - Cierre de F03-B: APTO CON CONDICIONES.
  - Inicio de F03-C: APTO CON CONDICIONES, solo con autorización.
  - Producción: NO APTO.


## 36. Anexo F03-C (2026-12-09): sincronización Edge–ERP y autoridad comercial distribuida

Detalle en `docs/RUNLY_EDGE_F03C_CENTRAL_SYNCHRONIZATION.md`.

- **Hecho.**
  - Edge híbrido: identidad firmada en modo `HYBRID`, vinculación de un solo uso con prueba de posesión, aprobación central por huella. Toda la comunicación es saliente y firmada; la central nunca llama al Edge.
  - Delegaciones firmadas por la central con ventana acotada, renovación y anti-rollback.
  - Existencias delegadas que la central descuenta de lo libre (`committedQuota` incluye lo retenido por cada Edge).
  - Rangos de folios delegados que el Edge no puede ampliar.
  - Devolución con autoridad `EDGE`.
  - Sincronización ascendente por cursor con acuses firmados, idempotencia, conflicto de contenido y dependencias. Descendente con paquete firmado aplicado en una transacción.
  - Revocación por tipo y ventana de recuperación.
  - Administración central en Identidad > Dispositivos y centro de sincronización en el Edge.
  - Checkpoint 0 (pendientes de F03-B3) cerrado con el binario release-lab.
  - Laboratorios:
    - `verify-edge-central` 12/12.
    - `edge-hybrid-pos-lab` 8/8 con dos binarios Windows.
    - `verify-edge-multi` 22/22 con dos establecimientos.
  - Migración aditiva `20270212000000_edge_central_sync`; M1–M9 en verde.
- **Abierto.**
  - B3-19 (conexión de WebView2 a Microsoft sin atribuir; reaparece también en el censo S8 de `edge-lab`).
  - Red física.
  - Panel central sin prueba de navegador con sesión.
  - Edge B con cliente sintético.
  - Rotación de generación y clave retirada probadas solo con eventos falsificados.
- **Dictámenes.**
  - Cierre de F03-C: APTO CON CONDICIONES.
  - Inicio de F03-D: APTO CON CONDICIONES, solo con autorización.
  - Producción: NO APTO.

## 37. Anexo F03-D (2026-12-10): operación local permanente, contingencia, respaldos y recuperación

Detalle en `docs/RUNLY_EDGE_F03D_PERMANENT_LOCAL_RESILIENCE.md`; runbooks en `docs/RUNLY_EDGE_RUNBOOKS.md`.

- **Hecho.**
  - Condiciones de F03-C cerradas:
    - rotación real de generación;
    - retiro de clave con autoridad de recuperación independiente;
    - vencimiento real de la delegación sin tocar el reloj;
    - panel central en navegador con sesión (P0–P8);
    - ventas centrales medidas durante la consolidación de uno y dos Edges (p95 ≤ 155 ms, 0 errores).
  - Edge permanente desde cero, sin nube: arranque, administración local, dos cajas Windows, recuperación de administrador y de clave solo con la custodia raíz.
  - Contingencia supervisada sobre el motor autónomo de F02:
    - cupo reservado por el Edge;
    - folios de contingencia exclusivos;
    - `BLOCKED` ante resultados desconocidos;
    - devoluciones bloqueadas;
    - regreso con consolidación única, en modo permanente e híbrido.
  - Respaldos cifrados y autenticados con clave de recuperación independiente y retención.
  - Restauración en `RECOVERY_REQUIRED` con rotación de clave; las cajas re-declaran folios y re-entregan lo posterior al respaldo (RPO de cajas 0 en el laboratorio; RTO ≈ 3 s).
  - Reemplazo de servidor aprobado por la central y servidor viejo rechazado.
  - Superficies mínimas en Edge, POS y ERP. Sin migraciones de Prisma.
- **Desviaciones.**
  - Rango de contingencia como arrendamiento exclusivo en la serie de la caja.
  - Contingencia como segmento de la sesión padre.
  - Devoluciones bloqueadas por completo.
- **Abierto.**
  - B3-19 y S8 sin cambios.
  - Red y hardware físicos.
  - Superficies sin conducción en navegador ni caja.
  - Cuarentena basada en el reloj de la caja.
  - Almacén de claves solo de archivos.
- **Dictámenes.**
  - Cierre de F03-D: APTO CON CONDICIONES.
  - Inicio de F03-E: APTO CON CONDICIONES, solo con autorización.
  - Producción: NO APTO.

## 38. Anexo F03-E (2026-12-10): candidata de liberación, instalación nativa y preparación de producto

Detalle en `docs/RUNLY_EDGE_F03E_RELEASE_CANDIDATE.md`; guías en `docs/RUNLY_EDGE_WINDOWS_GUIDES.md`; lista piloto en `docs/RUNLY_EDGE_PILOT_CHECKLIST.md`; F04 en `docs/RUNLY_F04_DEVICE_HUB_SPEC.md`.

- **Hecho.**
  - CP0: integridad y seguridad de la superficie del Edge (`verify-edge-f03e-cp0`).
  - CP1: distribución nativa de Windows con host de servicio, PostgreSQL 18 propio en loopback, cadena real de migraciones con capa de compatibilidad, asistente de configuración e instalador NSIS de laboratorio con respaldo verificado previo a la actualización; migración fallida bloquea el Edge.
  - CP2: centro de administración en siete áreas, con respaldos, estado y diagnóstico desde el host; la contingencia de caja conserva el mensaje del resultado.
  - CP3: recorridos A–D en verde sobre la instalación real y el árbol fuente; regresiones completas; artefactos con SHA-256; sonda WebView2 acotada.
- **Abierto.**
  - Firma, modo servicio, DPAPI entre cuentas o TPM.
  - Red y hardware físicos.
  - B3-19 / S8 (origen identificado, mitigación no integrada).
- **Dictámenes.**
  - Cierre de F03-E: APTO CON CONDICIONES.
  - Piloto controlado: NO APTO hasta cumplir las condiciones de distribución.
  - Inicio de F04: APTO CON CONDICIONES, solo con autorización.
  - Producción: NO APTO.

## 39. Anexo F04-A (2026-12-10): Device Hub Core e impresión térmica Windows

Informe: `docs/RUNLY_DEVICE_HUB_F04A_CORE_WINDOWS_PRINTING.md`.

- **Entregado.** Generador ESC/POS en Rust (PC858, 58/80 mm, raster, QR, códigos de barras, corte por perfil), adaptador `ESCPOS_RAW` por el spooler de Windows junto al `WINDOWS_GDI` existente, perfiles y alias por terminal (migración local 13), hash y largo del payload en cada trabajo, pantalla de Device Hub en el POS, contrato cerrado de solicitudes de dispositivo en `packages/local-identity`, laboratorio `device-hub-lab.mjs` (20/20) y regresiones de receipt, till, refund y pos-lab en verde.
- **No entregado.** Hardware físico, red, Bluetooth, cajón, escáneres configurables, consumidor RME3, pasada release propia, `https-lab`/Edge sin reejecutar, B3-19/S8 sin integrar, servicio de Windows.
- **Ajuste a la especificación F04.** TCP 9100, serie y cajón pasan de F04a a F04-B; lectores a F04-C.
- **Dictámenes.** Cierre de F04-A: APTO CON CONDICIONES. Hardware físico: NO APTO. Inicio de F04-B: APTO CON CONDICIONES, solo con autorización. Producción y piloto: NO APTO.


## 40. Anexo F04-B (cierre 2026-12-11): impresión avanzada, LAN, Bluetooth Classic y cajón

Informe: `docs/RUNLY_DEVICE_HUB_F04B_ADVANCED_PRINTING_CASH_DRAWER.md`. SHA final de código `d48f76adf`, todo local.

- **Entregado.** Registro de dispositivos (migración 14), varias impresoras con propósitos y alterna manual, transportes TCP (LAN) y COM (Bluetooth Classic), cajón con intención durable e idempotencia, pantalla Device Hub, pruebas de actualización v12/v13.
- **Cierre.** Resolver un trabajo UNKNOWN o declarar que no salió exige supervisor (propio `device.recover` o PIN de otro supervisor), comprobado en Rust; resolver nunca imprime y el reenvío es un trabajo nuevo enlazado por `replaces_job`. Contingencia integrada en el binario release-lab bajo Edge híbrido (HP1-HP3): un pulso y un comprobante, nada repetido tras consolidar.
- **Regresiones (secuenciales, binarios del código final).** cargo 113/0 (6 ignoradas), receipt 21/21, refund 21/21, till 31/31, pos 57/57, https 21/21, edge-pos 48/49 (solo B3-19), edge-hybrid 18/18, F04-A 20/20, F04-B 32/32, rendimiento OK (p95 de confirmación 6.6-9.3 ms), build web y lint OK.
- **No entregado.** Hardware físico, Bluetooth real, BLE, cajón y reasignación en el SDK.
- **Abierto.** B3-19 / S8: tercera sonda (lab 0, safe 2, hardened 1) confirma tráfico intermitente; ningún argumento integrado; sin aislamiento de red declarado.
- **Dictámenes.** Cierre de F04-B: APTO CON CONDICIONES. Hardware físico: NO APTO. Inicio de F04-C: APTO CON CONDICIONES, solo con autorización explícita. Piloto y producción: NO APTO.

## 41. Anexo F04-C (cierre 2026-12-11): motor de escaneo, lectores HID y terminales Android

Informe: `docs/RUNLY_DEVICE_HUB_F04C_SCANNING_HANDHELDS.md`. SHA final de código `2d121c21f`, todo local. Número de anexo tomado tras comprobar que no había anexos de F05-A en este plan.

- **Entregado.** Runly Scan Engine compartido (`@runly/core/scan`, evento `runly.scan-event/v1`, un contexto activo, cola serial, sin deduplicación global), lectores HID por teclado sin hooks globales, perfiles de captura por terminal y app (migración 15 del SQLite local), sección "Lectores" del Device Hub con asistente, integración en Runly POS (resolución exacta en Rust, `CODE_AMBIGUOUS`, `INVALID_CODE`, equivalencia UPC/EAN), bloqueo de lecturas durante cobro, PIN, autorización, devolución, formularios de caja y Device Hub, adaptador Android por intent (DataWedge y genérico) con pruebas JVM, consumidor de referencia en Inventario. CP0: el residual de F04-B (Reenviar tras un reemplazo) quedó corregido.
- **Regresiones (secuenciales, código final).** cargo 115/0 (6 ignoradas), core 34/34, local-identity 45/45, pos 57/57, till 31/31, receipt 21/21, refund 21/21, https 21/21, edge-pos 48/49 (solo B3-19), edge-hybrid 18/18, F04-A 20/20, F04-B 33/33, scan 35/35 (debug y release-lab), build web y lint correctos.
- **Mediciones (release-lab, inyección simulada).** Fin de lectura a línea en carrito p50 12 ms, p95 16 ms (n=40); ráfagas sin pérdidas ni duplicados. Ningún tiempo de lector físico.
- **No entregado.** Lectores y handhelds físicos, Bluetooth HID real, puente Android al webview, SDKs propietarios, Raw Input, cámara dentro del motor, peso variable (F04-D).
- **Abierto.** B3-19 / S8 sin cambios.
- **Dictámenes.** HID: APTO CON CONDICIONES. Bluetooth HID: APTO CON CONDICIONES sin evidencia propia. Captura contextual: APTO. Android: APTO CON CONDICIONES, solo adaptador. Consumidores externos: APTO CON CONDICIONES. Seguridad: APTO. Rendimiento: APTO CON CONDICIONES. Hardware físico: NO APTO. Cierre de F04-C: APTO CON CONDICIONES. Piloto y producción: NO APTO. F04-D solo con autorización explícita.

## 42. Anexo higiene de laboratorios (2026-12-11): aperturas de OneNote y destino de impresión

Informe: `docs/RUNLY_LAB_HYGIENE_PRINT_DESTINATION_SAFETY.md`. Commits locales `f6ddda121` y `d4fd0d4bd`.

- **Causa raíz (demostrada).** Los labs de Device Hub, el híbrido y una prueba Rust enviaban RAW real a la impresora del puerto `nul:`, que en el equipo es OneNote (Desktop), además de predeterminada. El controlador de OneNote lanza `ONENOTE.EXE /insertdoc` con cada trabajo.
- **Corregido.** Destino reservado `Runly Lab RAW sink` (solo receptor, sin respaldo); spooler real solo con `RUNLY_LAB_SPOOLER_PRINTER` autorizado (nunca OneNote ni la predeterminada; sin él, NO EJECUTADO); selector de Windows del Device Hub sin preselección; impresoras virtuales etiquetadas.
- **Evidencia.** 0 procesos OneNote nuevos en las repeticiones; F04-A 20 OK + 1 SKIP, F04-B 33/33, híbrido 18/18, perf PF1/PF2, cargo 117/0.
- **Dictámenes.** Higiene de impresión: APTO. Spooler RAW real: NO EJECUTADO hasta autorizar una impresora de laboratorio. F04-D solo con autorización explícita.

## 43. Anexo F04-D (cierre 2026-12-11): básculas, pantalla del cliente y etiquetas

Informe: `docs/RUNLY_DEVICE_HUB_F04D_SCALES_CUSTOMER_DISPLAY_LABELS.md`. SHA final de código `367a44728`, todo local. Número de anexo y migración local 16 tomados tras comprobar que no había anexos ni migraciones de F05-A.

- **Entregado.** CP0: corrección de lecturas truncadas en el ensamblador de teclado, marcadores de propiedad de labs, auditoría de TEMP en simulación (4508 carpetas / 2431 MB; nada borrado). Básculas MT-SICS nivel 0 por COM con evento `runly.weight-event/v1` (decimales exactos, fuentes separadas, estados y errores, tara documentada). Pantalla del cliente como segunda ventana nativa sin capacidades con proyección cerrada desde Rust. Etiquetas ZPL y TSPL con seis plantillas, saneamiento, perfiles declarados frente a verificados y cola persistente de F04-B. Device Hub con ocho pestañas.
- **No entregado.** Venta por peso (bloqueada: el POS local maneja enteros; migraciones necesarias en la sección 3.7 del informe), logotipo y rotación por elemento en etiquetas, otros protocolos de báscula, hardware físico.
- **Regresiones (secuenciales, código final).** cargo 126/0, core 35/35, local-identity 45/45, pos 57/57, till 31/31, receipt 21/21, refund 21/21, https 21/21, edge-pos 48/49 (solo B3-19), edge-hybrid 18/18, F04-A 20/20, F04-B 33/33, scan 35/35, básculas 25/25, pantalla 27/27, etiquetas 18/18, build web y lint correctos; 0 procesos de OneNote.
- **Mediciones (release-lab).** Confirmación comercial p95 6.2 / 6.3 / 8.4 ms (objetivo 300 ms). Carrito a pantalla del cliente p95 15 ms solo en debug. Ningún tiempo de hardware físico.
- **Abierto.** B3-19 / S8 sin cambios.
- **Dictámenes.** Básculas: APTO CON CONDICIONES (simulador). Venta por peso: NO APTO, bloqueada. Pantalla del cliente: APTO CON CONDICIONES (segundo monitor simulado). Etiquetas: APTO CON CONDICIONES (receptor y sumidero controlados); cola y reenvíos: APTO. Organización del Hub: APTO. Rendimiento: APTO CON CONDICIONES. Hardware físico: NO APTO. Cierre de F04-D: APTO CON CONDICIONES. Piloto y producción: NO APTO. F04-E solo con autorización explícita.

## 44. Anexo F04-E (cierre 2026-12-12): integración, consolidación y preparación de liberación del Device Hub

Informe: `docs/RUNLY_DEVICE_HUB_F04E_INTEGRATION_CERTIFICATION.md`; guías en `docs/device-hub/` (configuración, matriz central de compatibilidad, banco y lista de certificación física, diagnóstico, contrato de Ticket Designer, especificación de venta por peso, contratos Android). SHA inicial `f5857e70f`, SHA final de código `a87039499`, todo local. Número de anexo tomado tras comprobar que no había anexos de F05-A; Commerce Analytics no se tocó.

- **Entregado.** CP0: `commands.rs` dividido por dominio con la superficie intacta (32 comandos, prueba de igualdad entre handler, manifiesto ACL y permisos; faltaban `app_info` e `identity_provision_options` en el manifiesto), identidad de compilación embebida y preflight compartido que rechaza binarios desactualizados, auditoría de TEMP con `--expect` (4804 carpetas / 2731 MB; nada borrado). CP1: evidencia por dispositivo calculada en Rust (configurado, detectado, accesible, simulado, enviado, desconocido, confirmado por una persona, nunca certificado) en todas las pestañas. CP2: diagnóstico unificado sin abrir dispositivos y exportación saneada; consumidores y matriz de ataques documentados. CP3: lab integrado en debug + release-lab (22/22).
- **Defectos reales corregidos.** Veredicto de Edge no reflejado en la pantalla del cliente; caja sin catálogo tras revocación y nuevo aprovisionamiento (la revocación conservaba el estado de la proyección); caja sin serie de folios tras un cambio de caja (la necesidad de lote contaba series de toda la empresa).
- **No entregado (a propósito).** Venta por peso (solo especificación), importación de configuración, consumidores fuera de Runly POS, Android en webview, editor de tickets, hardware físico.
- **Regresiones (secuenciales, código final).** cargo 132/0, core 35/35, local-identity 45/45, scripts 11/11, Inventario 12/12, pos 57/57, till 31/31, receipt 21/21, refund 21/21, commerce 23/23, https 21/21, F04-A 20/20, F04-B 33/33, perf PF1/PF2, scan 35/35, básculas 23/23, pantalla 25/25, etiquetas 17/17, edge-pos 48/49 (solo B3-19), edge-hybrid 24/24, integrado 22/22, build web y lint correctos; 0 procesos de OneNote.
- **Mediciones (release-lab, dispositivos simulados).** Confirmación desde la UI p95 18 ms, captura a carrito p95 82 ms, pantalla del cliente p95 9-13 ms, confirmación híbrida p95 91 ms (objetivo 300 ms). Ningún tiempo de hardware físico.
- **Abierto.** B3-19 / S8 sin cambios.
- **Dictámenes.** Arquitectura, diagnóstico y preparación de Ticket Designer: APTO. Mantenibilidad, impresoras, cajones, escáneres, básculas, pantallas, etiquetas, SDK, seguridad, rendimiento, integración comercial y compatibilidad: APTO CON CONDICIONES. Consumidores externos, hardware físico y Android: NO APTO. Cierre técnico de F04 (desarrollo): APTO CON CONDICIONES. Certificación física, piloto y producción: NO APTO. F05-B solo con autorización explícita.

## 45. Anexo F05-B (cierre 2026-12-12): Ticket Designer y documentos comerciales versionados

Informe: `docs/RUNLY_COMMERCE_F05B_TICKET_DESIGNER.md`; ADR `docs/superpowers/specs/2026-12-12-f05b-ticket-designer-design.md`. SHA inicial `84ea804f8`, commits `3e960405a` (CP0) a `f04c0529c` (CP4) más el del informe, todo local. Número de anexo tomado tras comprobar que no había anexos de F05-A; Commerce Analytics no se tocó.

- **Entregado.** CP0: aislamiento de empresa en una instalación (trabajo pendiente de otra empresa bloquea el cambio; exportaciones filtradas por empresa). CP1: catálogo cerrado de 27 bloques y condiciones en JS y Rust con vectores de paridad (Clásico = layout v1), cuatro diseños base x 3 documentos x 58/80 mm, versiones inmutables (disparador en PostgreSQL y SQLite), asignación caja > sucursal > empresa > estándar, permisos por acción, distribución atómica con el perfil de recibo, versión en cada instantánea, reimpresión con su versión, paquete del Edge. CP2: editor web (biblioteca, documento, propiedades, vista previa gráfica y ESC/POS, teclado, deshacer, publicar, asignar, importar y exportar). CP3: prueba impresa de diseño en la caja sin efectos comerciales (capacidad propia), pestaña de diseños y diagnóstico en el Device Hub, autoría local en Edge permanente, Edge híbrido de solo lectura. CP4: labs y seguridad.
- **No entregado (a propósito).** Imágenes por plantilla, pantalla de diseños en el centro de administración del Edge, Label Designer (solo propuesta), tipos reservados QUOTE/LAYAWAY/KITCHEN/LABEL/ADMIN.
- **Regresiones (secuenciales, código final).** cargo 136/0, core 35/35, local-identity 53/53, scripts 11/11, API 17/17, plantillas 10/10, Inventario 12/12, pos 57/57, till 31/31, receipt 21/21, refund 21/21, commerce 23/23, https 21/21, aislamiento 8/8, F04-A 20/20, F04-B 33/33, perf PF1/PF2, scan 35/35, básculas 23/23, pantalla 25/25, etiquetas 17/17, edge-pos 48/49 (solo B3-19), edge-permanent 23/23, edge-hybrid 26/26, integrado 22/22, caja con diseños 11/11, editor 11/11, build web y lint correctos; 0 procesos de OneNote.
- **Mediciones (release-lab, diseño activo).** Confirmación desde la UI p50 14 / p95 41 ms (F04-E 16 / 18 ms, n = 10), invocación p95 10 ms, recibo con diseño p95 4 ms; objetivo 300 ms cumplido.
- **Abierto.** B3-19 / S8 sin cambios. Migración Prisma `20270216000000_pos_receipt_templates` aplicada solo en bases desechables.
- **Dictámenes.** Aislamiento de empresa, plantillas, versiones, operación sin conexión y seguridad: APTO. Editor, impresión, Edge y rendimiento: APTO CON CONDICIONES. Cierre de F05-B: APTO CON CONDICIONES. Piloto y producción: NO APTO. F05-C solo con autorización explícita.

## 46. Anexo F05-C0 (parcial, 2026-12-12): unidades y cantidades fraccionarias, CP1 en línea

Número de anexo provisional: coordinar con F05-A. Detalle, ADR, matriz de impacto y dictámenes: `docs/RUNLY_COMMERCE_F05C0_UNITS_WEIGHTED_SALES.md`.

- **Hecho (CP1).** Cantidades exactas con escala 3 (`numeric`, aritmética Decimal), unidades `PIECE/KG/L/M` con mínimo e incremento por artículo, existencias y devoluciones fraccionarias exactas en el motor comercial en línea, migración aditiva `20270217000000_commerce_units_exact_quantities` que conserva los valores históricos. Verificado con PostgreSQL real desechable y oráculo entero independiente (recorrido 25 kg / 0.850 kg / devolución 0.300 kg, idempotencia, últimas existencias, acumulación), más 89 pruebas PostgreSQL de Commerce/POS existentes.
- **Bloqueado explícitamente.** Cupos de terminal, delegaciones Edge y proyección sin conexión rechazan artículos no `PIECE` hasta CP2/CP3.
- **Pendiente.** CP0, CP2 (SQLite/Rust, básculas, UI), CP3 (Edge, contingencia), CP4 (devoluciones sin conexión, documentos, Analytics, rendimiento) y pantalla de unidades en el catálogo. F05-C0 no está cerrada; producción y piloto siguen NO APTO.

- **CP3-A y CP3-B (2026-12-14, commits locales sin push).** CP3-A: el Edge permanente vende medidos desde el libro compartido (dos cajas reales, 1.000 kg contra 2 x 0.600 kg: una venta, 0.400 kg). CP3-B: migracion `20270220000000` pasa las delegaciones del Edge a `numeric(14,3)` con negociacion exact-v1 y retiene lo historico (probada sobre base poblada, incluida la migracion interrumpida); Edge hibrido real con dos Runly POS: 0.850 kg bajo una delegacion de 10.000 kg, consolidacion unica, liberacion parcial. Pendiente: CP3-C (contingencia fraccionaria), CP3-D (barrido, rendimiento, binario anterior real), CP4.
- **CP3-C (2026-12-15, commits locales sin push: `5374bdbb4`, `92ea612a6`, `2f8c817f0`).** CP3-C0: concurrencia residual con central y dos Edges reales (venta central contra consumo del Edge, dos Edges, liberacion contra ventas, acuse gastado), sin defectos. Contingencia fraccionaria con dos Runly POS reales: Edge permanente (25.000 kg, cupos 3.000 y 2.000, 0.850 kg = 76.42, agotamiento exacto, exceso rechazado, reinicio, consolidacion una sola vez, libro 25.000 a 20.000) e Edge hibrido (central consolida +5.000); resultado desconocido con caja real y con fallos inyectados; 50 ventas release en contingencia p50 13 ms / p95 15 ms. Dos defectos reales corregidos (cabecera exact-v1 ausente al instalar cupos de contingencia; remanente fraccionario invalidaba la concesion). `cargo test` 149 OK, verificadores y laboratorios PASS salvo B3-19/S8 (abiertos). Sin migraciones nuevas. Pendiente CP3-D (barrido, binario anterior real, documentos, recuperacion, mediciones) y CP4. Detalle y dictamenes: `docs/RUNLY_COMMERCE_F05C0_UNITS_WEIGHTED_SALES.md`, seccion 14. Producción, piloto y certificación física: NO APTO.
- **CP3-D (2026-12-15, commits locales sin push: `a189e2b1c`, `14216f7c9`, `6c6f67383`, `36f7f2006`, `444b43e77`, `d329f7663`, `456450154`).** Recuperacion del Edge permanente e hibrido desde un respaldo anterior a una venta fraccionaria del Edge y a una venta de contingencia fraccionaria pendiente: cantidades, ledger, delegacion y central iguales al oraculo, reenvios sin efecto, autoridad antigua rechazada. Resultados desconocidos sobre transporte con perdida real (X0-X6). POS antiguo real (c488669b5, esquema 17) contra el Edge nuevo: medido rechazado, piezas intactas; Edge y central anteriores reales NO certificados (bloqueo documentado). Un cambio de producto: aviso explicito de diseno incompatible. Documentos con kg (vista previa, copia, historial) y pantalla del cliente verificados en caja real. Rendimiento release: F8 a confirmada p95 74.2 ms (autonomo, n=50), consolidacion autonoma release 2525 ms por 50 ventas, IPC de contingencia p95 15 ms; faltan interfaz en Edge, concurrencia, impacto de sincronizacion y Edge->central x50. Regresiones: cargo 149 OK (7 ignoradas), verificadores y laboratorios PASS salvo B3-19/S8 (abiertos), lint y build:web OK. Sin migraciones nuevas. Plan de CP4 (devoluciones fraccionarias) en `docs/RUNLY_COMMERCE_F05C0_UNITS_WEIGHTED_SALES.md`, secciones 14b y 15. CP4, F05-A y promociones sin iniciar. Produccion, piloto y certificacion fisica: NO APTO.
- **CP2 (2026-12-14, commits locales sin push).** CP2-A (SQLite/Rust, migracion 018), CP2-B (cupos y consolidacion), CP2-C (interfaz, bascula, documentos) y CP2-D (laboratorio integrado sobre el binario Windows real, 44/44 OK; release p95 F8 a confirmada 107.9 ms con 50 ventas) cerrados en laboratorio. Defecto de producto corregido: doble descuento de cupo tras consolidar. Politica de reservas documentada. Pendientes: B3-19/S8, CP3 (Edge), CP4 (devoluciones sin conexion), hardware fisico. Detalle: seccion 12 del documento F05-C0.

- **CP4 (2026-12-15, commits locales sin push: `28b462c96`, `ceb5a3cff`, `1ce2ab7f6` y siguientes), parcial.** Devoluciones fraccionarias en milesimas exactas en el POS autonomo (binario Windows real: 26.97 / 49.45 / suma 76.42), Edge permanente e hibrido (Edge real, cajas sinteticas: concurrencia, delegacion `returned`), central PostgreSQL y comprobante con unidad; rendimiento release IPC p95 44.3 ms (n=50). Pendientes declarados: cajas Windows reales bajo Edge, resultados desconocidos con proxy, cupo posterior al respaldo, ESC/POS fraccionario, reproduccion historica fiel, latencias desde la interfaz y bajo carga. B3-19/S8 abiertos. Detalle: seccion 16 del informe F05-C0.
- **Cierre final de F05-C0 (2026-12-15, commits locales sin push: `2f8d3eb15`, `1d336f386`, `f7b3baea8`, `1b9dcce1f`, `9813d2a9c`).** Dos cajas Windows reales devuelven entre si en Edge permanente e hibrido (central desconectada, consolidacion, delegacion consumida/devuelta conservada), vectores multi-impuesto, resultados desconocidos de devolucion sobre transporte real, y recuperacion con cupo posterior al respaldo retenido en reconciliacion. F05-C0 queda APTO CON CONDICIONES en desarrollo y laboratorio; pendientes: ESC/POS fraccionario, reimpresion historica tras cambio de plantilla, rendimiento integral release, certificacion fisica, compatibilidad antigua, piloto y produccion (NO APTO). Ver seccion 17 del informe F05-C0.

- **F05-A Commerce Analytics / Entrega 2 (2026-12-15, commits locales sin push).** Contrato `analytics-v1`, API, interfaz `Analitica`, permisos, exportaciones y analitica de Edge sobre el mismo servicio; PostgreSQL 9/9, interfaz real 17/17, medicion con 100 mil ventas. Costos historicos no existen (utilidad/margen `UNAVAILABLE`). **POS autonomo sin reportes locales: criterio de salida incompleto, Entrega 3 no iniciada.** Produccion y piloto: NO APTO. Detalle: `docs/RUNLY_COMMERCE_F05A_ANALYTICS.md`.
- **F05-A completa y Commerce Pro bloque 1 (2026-12-16, commits locales sin push).** Costos historicos inmutables por linea, utilidad/margen con cobertura, marca, stock minimo, valoracion, mermas y reportes locales del POS autonomo (Rust/SQLite). PostgreSQL 12/12, interfaz real 25/25, Rust 1/1, paneles de caja y Edge en navegador con JSON real. Listas de precios/promociones/paquetes, importacion de catalogo y reportes programados: especificados en `docs/superpowers/specs/2026-12-16-commerce-pro-design.md`, no implementados. Produccion y piloto: NO APTO.
