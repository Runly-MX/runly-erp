# Runly POS AirFlow: function inventory and parity matrix (Delivery 3)

Status: frozen at 0.11.0-rc.5 (section 7). Date: 2026-12-19 (sections 5-6 added by the closure audit on 2026-12-18).

Rule: AirFlow only arranges what the engine already runs. A function appears in the interface only if an engine
command executes it on this device with the current grant; otherwise it is hidden or shown disabled with the reason.

Legend: **AF** shown in AirFlow; **AF-gated** shown only when the grant/topology enables it; **hidden** exists in the
engine with no product button (by design); **n/a** not offered by the engine (never shown).

## 1. Engine command surface (Tauri)

| Command | Product UI | Where in AirFlow | Notes |
|---|---|---|---|
| identity_status, app_info | AF | screen router, Más > Diagnóstico | |
| identity_provision, identity_provision_options, edge_probe | AF | Vincular esta caja (setup) | code or file; Edge discovery |
| identity_login, identity_logout | AF | login, Más > Cambiar de cajero (F3) | PIN keypad, keyboard |
| identity_authorize, identity_renew | hidden | automatic | grant renewal runs from sync; no button |
| shell_status, shell_set_kiosk, shell_set_autostart, shell_update_check | AF | Equipos > Shell | |
| shell_update_verify, shell_update_apply | hidden | | signed update apply stays an operator/installer step (F08) |
| local_catalog_search | AF | Vender: visual grid and counter list, search, scanner | |
| catalog_images | AF | Vender: product photo on the tile | verified bounded cache; monogram when no photo is cached (photo-lab) |
| pos_cart (add, setQty, addWeight, discount, suspend, resume, prepare...) | AF | cart panel | discounts within grant limits |
| pos_cart customers/setCustomer | AF-gated | cart header: Cliente | only with `posPolicy.customers`; name and price group only, never credit or points (customer-lab) |
| pos_till open/close/count/movement/movements/sessions | AF | Caja sheet, Entradas y salidas (F6), Arqueo y corte (F7), Cortes anteriores | |
| pos_till chargeBegin/charge/chargeStatus/chargeAbandon/attempts | AF | Cobrar sheet | interrupted charge resolution |
| pos_till paymentMethods/chargeTender/chargeTenderVoid | AF-gated | Cobrar sheet: Tarjeta, Mixto | only with `posPolicy.payments.card`; void needs supervisor |
| tender_online | AF-gated | Cobrar sheet: Crédito, Puntos, Transferencia | online with the central only; never under an Edge |
| quote_online, pos_cart quoteContext/fromQuote | AF | Caja > Cotizaciones | online with the central only; the cart of a quote keeps its lines locked |
| pos_till refund* | AF | Devolución (F12) | per-method: cash, card reversal when the sale had card |
| pos_till incidents, analytics, sales, sale, folio, quotas | AF | Incidencias, Analítica, Ventas (F10) | |
| pos_doc, pos_print | AF | Ventas, Impresiones (F11), ticket after sale | reprint, queue, supervisor for UNKNOWN jobs |
| local_history | AF | Ventas | |
| local_pending | hidden | | lab/diagnostic read |
| sync_run, sync_status | AF | status pill, Conexión y sincronización | |
| commerce_status, commerce_recovery | AF | Conexión y sincronización | |
| edge_sale_commit, edge_read, edge_refund | AF-gated | sale/refund paths in Edge topology | Edge registers only |
| edge_contingency_* | AF-gated | Conexión > Edge workspace | Edge topology only |
| storage_backup, storage_restore, storage_verify, identity_recover_export | hidden | development section (stripped from product builds) | unchanged from pre-AirFlow product; recovery is a support procedure |
| local_sim_create | hidden | development section | refused in every POS build (`PREPARATION_ONLY`: compiled with an app id); development section stripped from product |

## 2. Payment methods

| Method | Engine | AirFlow | Reason |
|---|---|---|---|
| Efectivo | yes | AF | |
| Tarjeta (terminal externa, registro) | yes, gated | AF-gated | registers an externally approved card (auth code, last 4); no processing |
| Mixto (tarjeta + efectivo) | yes, gated | AF-gated | at most one cash entry; only cash gives change |
| Transferencia | online, verified by a person | AF-gated | registered on the register, confirmed in the ERP Conciliación by another person, then recorded; unavailable offline and under an Edge (tender-lab U5/U6) |
| Crédito de cliente | online, central hold | AF-gated | the central authorizes a hold against the limit; unused holds are released at the next sync (tender-lab U2/U3/U10-U12) |
| Puntos | online, central hold | AF-gated | same hold mechanism as credit (tender-lab U4) |
| Pasarela bancaria | not in engine | not shown | needs separate spec and owner authorization |

## 3. Devices (F04)

| Function | AirFlow | Notes |
|---|---|---|
| Printers LAN/COM/spooler, drawer | AF (Equipos) | |
| Scanner HID/camera/Android | AF (Equipos, Vender) | scan to cart on the sale screen |
| Scales | AF (Equipos, weighed items in cart) | |
| Customer display | AF (Equipos; customer.html) | card part shown in the payment summary |
| Labels | AF (Equipos) | |
| Ticket designer templates | AF (print path) | |

## 4. Pending for parity

| Item | State |
|---|---|
| Product photos in the grid | done 2026-12-18 (photo-lab 6/6) |
| Customers (minimal local data, price groups) | done 2026-12-18 (customer-lab 6/6); Edge registers never receive customers; credit and points remain online-only |
| Card reconciliation list | done: ERP Conciliación (`pos_payment_review`, migration applied only on disposable DBs); browser QA 12/12 (`.e2e/pos-airflow-reviews-ui.mjs`, local evidence) |
| Quotes on the register | done: Caja > Cotizaciones (create from the cart, list, refresh, cancel, charge); quoted lines pinned to the quoted price and locked; the import verifies them against the quote and uses it once (Rust payments test, PostgreSQL commerce-sync test, tender-lab U13-U15) |
| Layaways on the register | not delivered: advances are payments on a central POS session; taking them in the register drawer needs a new link between the local till and the central order (risk of counting the cash twice). Layaways stay in the ERP POS |

Verification evidence for each row lives in the labs listed in `docs/RUNLY_POS_AIRFLOW_CANDIDATE.md`.

## 5. Surfaces: which ones run AirFlow (closure audit, 2026-12-18)

Checked in code: only `apps/local-runtime/ui/index.html` loads `@runly/pos-ui`. No React binding of the package exists, so
no ERP or web surface uses it. Full audit: `docs/RUNLY_POS_AIRFLOW_CLOSURE_AUDIT.md`.

| Surface | Code | UI today | AirFlow |
|---|---|---|---|
| Native register, Windows | `apps/local-runtime/ui` | AirFlow | yes, candidate 0.11.0-rc.2 |
| Native register, Android | same UI, `build-android.mjs` | last APK is 0.10.0-rc.2 (pre-AirFlow) | not built, not validated |
| Customer display | `apps/local-runtime/ui/customer.html` | AirFlow tokens and font from `@runly/pos-ui` | yes |
| Edge admin center | `apps/api/src/edge/edge-admin.html` | AirFlow tokens and font served by the Edge (`/edge/pos-ui/`) | yes |
| Edge workspace on the register | `edge-workspace.js` inside the native UI | AirFlow | yes |
| Independent web POS (POS host, kiosk) | `apps/desktop/src/shell/pos` | `@runly/ui` components on AirFlow tokens (`packages/pos-ui/src/erp.css`, `useAirflow`) | yes |
| POS inside the ERP: operating screens (Caja, Comandero, Cocina, register by link) | `apps/desktop/src/modules/runly.pos` | AirFlow tokens through `PosThemeScope` (company accent kept; default AirFlow blue) | yes |
| POS inside the ERP: admin tabs (Órdenes, Cotizaciones, Clientes, Conciliación, Analítica, Configuración) | same | Runly ERP look | by decision: admin tabs keep the ERP look and the module colour |
| Ticket Designer | `apps/desktop/src/modules/runly.identity/screens/receipt-designer` | AirFlow tokens (`useAirflow`) | yes; Edge manages templates (list, assign) without a visual editor |
| Catalog, inventory, waste, import/export | `runly.catalog` screens | Runly ERP look | no (back-office, not a register screen) |
| Prototype only | `design/pos-airflow` | fictitious data | views not carried to the product: transfer pending-verification flow, credit, points |

## 6. Functions by surface

| Function | Online engine (ERP, web POS) | Native register | Gap |
|---|---|---|---|
| Cash | yes | yes | |
| Card | yes (`CARD`, reference), reconciled by batch in Conciliación | registered external approval, mixed | |
| Transfer | yes: registered, confirmed by another person in Conciliación, applied once (sales and customer abonos) | yes, online (same review) | |
| Store credit | yes: credit book, limit, due days, customer lock (`pos-customer-service.js`) | yes, online (central hold) | none offline, by decision |
| Points | yes: points book, redeem as payment, earn on full payment | yes, online (central hold) | none offline, by decision |
| Quotes | yes (`pos-quote-service.js`) | yes, online (pinned lines, verified at import) | |
| Layaways | yes (`pos-layaway-hold.js`) | no | see section 4 |
| Restaurant (floor, comandero, kitchen, table transfer) | yes, AirFlow on the operating screens | no | the native register is a retail register; restaurant runs in the ERP/web POS (AirFlow) |
| Prices, promotions, wholesale | yes (pricing v1, JS) | yes (same vectors in Rust); customer price groups | |
| Refunds by method | yes | yes (cash, card reversal registered) | |
| Analytics | yes | yes (local, cost unavailable on devices) | |

## 7. Frozen at 0.11.0-rc.5 (2026-12-19)

AirFlow design and implementation are closed; no further redesign. rc.5 adds no function and changes no engine command:
it carries the owner's visual review of rc.4 (`docs/RUNLY_POS_AIRFLOW_RC4.md` section 9) plus two closing adjustments.

| Surface | Change in rc.5 | Parity effect |
|---|---|---|
| ERP POS, Analítica | the chat bubble folds to an edge tab, as in Commerce Pro and Ticket Designer; it still opens the chat and covers no KPI | none |
| Native register (Windows and Android), sale header | the header shows the customer or "Público en general"; on a short landscape screen a long name is cut, and a tap on the header shows it whole (another tap folds it); ticket lines and Cobrar keep their space | none |

Matrix above unchanged: layaways and restaurant stay in the ERP/web POS; credit and points stay online-only.
Verification on the final rc.5 artifacts: `docs/RUNLY_POS_RC5_CERTIFICATION.md`. rc.6 (F08 preparation) changes no function or screen: `docs/RUNLY_POS_RC6_CERTIFICATION.md`.
