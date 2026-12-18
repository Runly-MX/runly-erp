# Runly POS AirFlow: implementation closure log

Continuity record for the owner brief "Cierre efectivo de implementación" (2026-12-18). Source of the scope:
`docs/RUNLY_POS_AIRFLOW_CLOSURE_AUDIT.md` (section 8), `docs/RUNLY_POS_AIRFLOW_PARITY.md`, the approved AirFlow specs.
Rules: local commits only; no push, deploy, real migration, firewall change or invented certification. Migrations only on
disposable local databases. Development, software validation, physical certification, security and production stay separate.

Owner decisions recorded in the brief (no further approval needed): credit and points on the register when online with
central authority; transfers registered, verified manually by an authorized person and reconciled; card reconciliation
list; quotes and layaways on the register through the existing engines; restaurant in AirFlow; no bank gateway; no new
offline authority; B3-19 stays a certification blocker; provisional logo.

## Blocks

| Block | Content | State |
|---|---|---|
| B1 | D1: instance URL in the sealed identity, display preferences in `shell.json`, flushed writes, visible cause when sync has no destination | code + Rust tests committed (`283cf04de`, `f4a62e573`); real-executable `instance-lab.mjs` 7/7 (normal close, `taskkill /F`, WebView2 folder deleted, sale delivered once, other address refused) |
| B2 | D5: Rust test directories removed (guard + sweep of earlier runs) | committed (`31cfaa01c`); 181 Rust tests pass |
| B3 | D3: real clicks restored (41 places) through `scripts/lab-ui.mjs`; T6a/P2a cashier refused, supervisor allowed | done: full batch 2026-12-18 on the rebuilt binaries; T6a and P2a pass (cashier refused, no job; supervisor allowed). Real clicks found and fixed a product defect: a revoked register opened the link wizard with no way to its sales recovery (`setup.js`) |
| B4 | Lab windows no longer take the focus (`RUNLY_LR_LAB_NOFOCUS`, set by the lab preflight; window created hidden, shown without activation) | done; no lab window took the focus during the batch |
| F1 | `.artifacts/f03e-*` reviewed against `RUNLY_EDGE_F03E_RELEASE_CANDIDATE.md`: rc.2/rc.3 staging and the extracted PostgreSQL zip deleted (1.40 GiB); installers and rc.1 staging kept | done |
| C | AirFlow on every surface (web POS, ERP POS, Edge admin, customer display, Ticket Designer, restaurant) | not started: spec next |
| D1 | Central side: `pos_payment_review` migration, review service (transfers four-eyes, card reconciliation), credit/points holds counted by every limit check, device routes `tender-authorize`/`tender-release`/`transfer-request`/`transfer-status`, ERP routes `/pos/payment-reviews*`, permission `pos.payments.verify`, import accepts online tenders only with their central id | written; PostgreSQL tests running |
| D2 | Register: online tenders in Rust, charge UI, tender lab | next, after the batch |
| D (rest) | Conciliación screen, quotes/layaways on the register, restaurant, reports | pending |
| E | Validation and new Windows + Android candidate | not started |

## Known local gaps found while working

- ERP POS transfers are still captured as paid when a reference is typed (`pos-payment-service.js`); they now appear in the
  verification list, but a true pending state needs the order engine to keep the payment PENDING outside `paidAmount` until
  a person confirms. Local fix, planned after the register slice.

## Next exact step

When the background rebuild finishes: run `instance-lab`, then the batch (`sh apps/local-runtime/scripts/airflow-batch.sh`)
and fix what the real clicks reveal; commit the lab changes; then write the C/D spec.
