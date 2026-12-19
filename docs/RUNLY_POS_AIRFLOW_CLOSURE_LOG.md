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
| C | AirFlow on every surface | 2026-12-19: one token source (`packages/pos-ui/src/erp.css`, the values of `tokens.css`) on the `@runly/ui` components: ERP operating screens Caja/Comandero/Cocina/register by link through `PosThemeScope` (company accent kept, default AirFlow blue, AirFlow radii), web POS shell and Ticket Designer through `useAirflow()` (on `<html>` while mounted, so portaled dialogs follow). Customer display and Edge admin read `tokens.css` and SN Pro directly. Admin tabs keep the ERP look and the module colour (owner rule after the November rollback). Evidence: `.e2e/pos-airflow-surfaces-ui.mjs` 26/26 on a disposable stack (Caja, Comandero, Cocina, Ticket Designer in AirFlow light/dark, desktop/phone, contrast AA, no overflow; Conciliación keeps the Runly look; leaving the POS drops the scope); display-lab 25/0, edge-admin-center-lab 6/0, ticket-designer-lab 12/0. Found and fixed: the ERP Ticket Designer was unreachable (its route was not a menu entry, the navigation guard refused it even with every permission); the company brand written inline on `<html>` overrode the AirFlow accent |
| D1 | Central side: `pos_payment_review` migration, review service (transfers four-eyes, card reconciliation), credit/points holds counted by every limit check, device routes `tender-authorize`/`tender-release`/`transfer-request`/`transfer-status`, ERP routes `/pos/payment-reviews*`, permission `pos.payments.verify`, import accepts online tenders only with their central id | committed (`5eb6b195e`); PostgreSQL tests 4/4 plus the 24 existing customer/card/commerce-sync tests |
| D2 | Register: credit/points/transfer tenders in Rust (migration v24, `tender_online` command, sale payments with the central id, receipt labels, local refund of an online-paid sale refused with `REFUND_AT_INSTANCE`), charge UI (reasons when off, transfer wait with "Verificar transferencia", release of a hold), `tender-lab.mjs` | done 2026-12-18: Rust 183/0; tender-lab 11/0 on the real executable (credit, limit, points release, transfer confirmed by an ERP person, transfer rejected, unauthorized operator, instance unreachable, refund blocked); card/customer/pos/till/refund/receipt/commerce/f05c0-refund/edge-hybrid-pos green. Real clicks found a defect: Esc did not close the charge sheet once focus left the inputs (fixed in `till.js`) |
| D3 | Supervised "Cambiar dirección": a different supervisor approves, the new address must accept the device's signed request before it is kept | done 2026-12-18 (`447edd3f0`): instance-lab 10/0 (I7a refused address, I7b self-approval refused, I7c moved through the UI), f05c0-pos 45/0 (P2 passes through the same path), shell 14/0 |
| D4 | ERP "Conciliación" screen (`/pos/conciliacion`, permission `pos.payments.verify`): transfers por verificar (confirm with bank movement / reject with reason), cards por conciliar (batch reference, never called a refund), holds sin venta (release), history | written, lint and web build pass; browser QA pending on a database with the `pos_payment_review` migration (dev DB not migrated by rule) |
| D5 | ERP transfer true pending state: the cashier registers the transfer (`POST /pos/orders/:id/transfer-requests`), it waits in Conciliación, and `addPayment` accepts a TRANSFER only with `transferReviewId` of a request another person confirmed, bound to that order and amount, consumed once (`TRANSFER_UNVERIFIED` otherwise). Charge dialog: register, wait/verify, apply; amount locked once registered | API done: PostgreSQL 8/0 (new ERP case), POS unit tests 87/0, lint + web build pass; browser QA pending on a migrated DB |
| D6 | Customer abonos by transfer: register, confirm by another person, apply once to that customer and amount (`47967c1be`) | PostgreSQL 18/18 (customers + reviews); browser QA in item D9 |
| D7 | Credit/points holds recovered on abandon, lost answer, restart, cancellation and repeated sync: the register notes each hold before asking, its next sync releases holds of abandoned or unrecorded attempts (`8ca76a742`); stale holds are released by a person in Conciliación (no automatic expiry: a hold may belong to a confirmed sale not yet imported) | Rust payments 11/11; PostgreSQL reviews 6/6; tender-lab U10-U12 |
| D8 | Quotes on the register (online only): Caja > Cotizaciones creates, lists, refreshes, cancels and charges quotes kept by the central (`quote_online`, signed device routes over `pos-quote-service`); a charged quote builds a cart whose quoted lines keep the quoted price and are locked; the import verifies them against the quote, checks validity at the sale time and marks it CONVERTED once (QUOTE_ALREADY_USED / QUOTE_MISMATCH / QUOTE_EXPIRED / QUOTE_CANCELLED reconcile otherwise) | PostgreSQL commerce-sync 10/10 (quoted price kept after a price rise, reuse and mismatch refused, repeated consolidation stable); Rust payments 12/12; tender-lab U13-U15 |
| D8b | Layaways on the register | not delivered, by analysis: advances are payments on a central POS session; taking them in the register drawer needs a new link between the local till and the central order, with a real risk of counting the cash twice. Layaways stay in the ERP/web POS (AirFlow) |
| D9 | Browser QA of Conciliación and the ERP transfer modes on a disposable stack with all migrations (dev DB untouched) | `.e2e/pos-airflow-reviews-ui.mjs` 12/12; found and fixed a crash (`a532bea97`) |
| D10 | D1 confirmed: WebView2 storage deleted + restart keeps the linked address, preferences and sync, with no wizard, one device and the same company | instance-lab 10/0 (I4/I5 assert no wizard, one device, order of the same company) |
| D11 | edge-pos C0 intermittent: lab preparation, not a product race. The CP4 handover click on register 2 was best effort; a missed click left a pending refund handover, and C0's first confirm then met UNRESOLVED_REFUND. The click is now asserted and C0 logs its precondition and push error | edge-pos 59/1 (only B3-19) with the precondition clean |
| D (rest) | Restaurant on the native register | by decision: the native register is a retail register; restaurant runs in the ERP/web POS, now in AirFlow |
| E | Validation and new Windows + Android candidate | 2026-12-19: candidate `0.11.0-rc.3` from `d5d85be5f` (clean): Windows product installer (lab-override scan passed) and Android x86_64 APK; full 27-lab batch green except B3-19; Android lab 12/0 on an emulator (own AVD, headless, closed after); details and hashes in `docs/RUNLY_POS_AIRFLOW_CANDIDATE.md`. Unsigned, not production |

## Known local gaps found while working

- Customer abonos by transfer: closed in D6.
- edge-pos C0: diagnosed in D11 (lab preparation).
- Product defect found by the U11 rework: "No se cobró" asked its reason inside the closed Caja sheet (`4e9ececec`).
- Layaways on the register: not delivered (D8b).
- Product defects found by the reworked tender lab (`b51bcf119`): Esc did not cancel a charge once a removed payment took the focus with it, and a refused abandon closed the sheet silently; both left an open attempt that came back as an interrupted charge.
- till-lab C0 (F8 right after the scan Enter) failed once in batch 5 and passed in batches 2, 4 and 6; it now reports the lines it saw. Watch it.
- A doc comment between `#[tauri::command]` and the function (from `447edd3f0`) broke the command-surface test; fixed in `31a1eefea`. Rust 185/0.

## Next exact step

Owner: install `0.11.0-rc.3` on a test instance (guide in `docs/RUNLY_POS_AIRFLOW_CANDIDATE.md`), physical checks (touchscreen, scanner, printer, arm64 phone). Open: B3-19 (needs an owner decision on the per-user firewall rule), signing and F08 items, layaways on the register (D8b) if ever wanted.

## Acceptance of 0.11.0-rc.3 (2026-12-18)

Verdict NOT READY TO CERTIFY; details, gallery, demo and findings in `docs/RUNLY_POS_AIRFLOW_ACCEPTANCE.md`. Fixed after
rc.3 (need rc.4): C0 scan-then-charge line loss (`433d1a488`), ERP Ticket Designer editor (`f8349ca07`). Open: A-1
native catalog sync with two products without SKU, A-2 upgrade right after closing / I8 1/3, B3-19, ARM64 on hardware.
