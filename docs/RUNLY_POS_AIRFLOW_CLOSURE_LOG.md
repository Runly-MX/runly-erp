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
| D1 | Central side: `pos_payment_review` migration, review service (transfers four-eyes, card reconciliation), credit/points holds counted by every limit check, device routes `tender-authorize`/`tender-release`/`transfer-request`/`transfer-status`, ERP routes `/pos/payment-reviews*`, permission `pos.payments.verify`, import accepts online tenders only with their central id | committed (`5eb6b195e`); PostgreSQL tests 4/4 plus the 24 existing customer/card/commerce-sync tests |
| D2 | Register: credit/points/transfer tenders in Rust (migration v24, `tender_online` command, sale payments with the central id, receipt labels, local refund of an online-paid sale refused with `REFUND_AT_INSTANCE`), charge UI (reasons when off, transfer wait with "Verificar transferencia", release of a hold), `tender-lab.mjs` | done 2026-12-18: Rust 183/0; tender-lab 11/0 on the real executable (credit, limit, points release, transfer confirmed by an ERP person, transfer rejected, unauthorized operator, instance unreachable, refund blocked); card/customer/pos/till/refund/receipt/commerce/f05c0-refund/edge-hybrid-pos green. Real clicks found a defect: Esc did not close the charge sheet once focus left the inputs (fixed in `till.js`) |
| D3 | Supervised "Cambiar dirección": a different supervisor approves, the new address must accept the device's signed request before it is kept | done 2026-12-18 (`447edd3f0`): instance-lab 10/0 (I7a refused address, I7b self-approval refused, I7c moved through the UI), f05c0-pos 45/0 (P2 passes through the same path), shell 14/0 |
| D4 | ERP "Conciliación" screen (`/pos/conciliacion`, permission `pos.payments.verify`): transfers por verificar (confirm with bank movement / reject with reason), cards por conciliar (batch reference, never called a refund), holds sin venta (release), history | written, lint and web build pass; browser QA pending on a database with the `pos_payment_review` migration (dev DB not migrated by rule) |
| D5 | ERP transfer true pending state: the cashier registers the transfer (`POST /pos/orders/:id/transfer-requests`), it waits in Conciliación, and `addPayment` accepts a TRANSFER only with `transferReviewId` of a request another person confirmed, bound to that order and amount, consumed once (`TRANSFER_UNVERIFIED` otherwise). Charge dialog: register, wait/verify, apply; amount locked once registered | API done: PostgreSQL 8/0 (new ERP case), POS unit tests 87/0, lint + web build pass; browser QA pending on a migrated DB |
| D (rest) | Customer abonos by transfer still apply on the reference (same rule pending there), quotes/layaways on the register, restaurant, reports, Edge photo distribution check | pending |
| E | Validation and new Windows + Android candidate | not started |

## Known local gaps found while working

- ERP POS sale transfers: closed in D5. Customer abonos (`pos-customer-service.js` payment) by TRANSFER still apply on the
  reference; same request/confirm/apply rule pending there.

- edge-pos C0-1a..C0-3 (refund with the Edge stopped and restarted) failed once in a grouped batch and passed on the
  immediate rerun of the lab alone (only B3-19 left): the first confirm after the Edge restart can land before it is ready.
  Not a D2 regression (D2 does not touch the Edge refund path); recorded as intermittent.

## Next exact step

Customer abonos by transfer through the same request/confirm/apply rule; then quotes/layaways on the register through
signed device routes reusing `pos-quote` / layaway services. Block C spec after that.
