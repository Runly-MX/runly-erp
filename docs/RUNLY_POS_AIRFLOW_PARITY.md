# Runly POS AirFlow: function inventory and parity matrix (Delivery 3)

Status: living document, updated with each AirFlow delivery. Date: 2026-12-18.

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
| Transferencia | blocked offline | shown disabled: "No disponible" | no verifiable confirmation offline |
| Crédito de cliente | not in engine | not shown | online authority required; separate spec |
| Puntos | not in engine | not shown | online authority required; separate spec |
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
| Card reconciliation list | deferred (needs a migration; disposable DBs only until authorized) |

Verification evidence for each row lives in the labs listed in `docs/RUNLY_POS_AIRFLOW_CANDIDATE.md`.
