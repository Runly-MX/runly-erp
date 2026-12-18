# Plan: Runly POS AirFlow implementation closure

Spec: `docs/superpowers/specs/2026-12-18-pos-airflow-closure-design.md`. Log: `docs/RUNLY_POS_AIRFLOW_CLOSURE_LOG.md`.
Each slice ends with its checks and a local commit. Runtime sources are never edited while a build or lab batch runs.

## Slice 1. Central review table and services (API only)
1. Forward migration `pos_payment_review` + Prisma model; permission `pos.payments.verify` in the catalog and seed.
2. `pos-payment-review-service.js`: card rows on import/capture, transfer requests, confirm/reject (four-eyes), reconcile,
   list/CSV; credit/points authorize/consume/release in `pos-customer-service.js` (new entry kinds).
3. Device routes in `offline-devices.js` (`tender-authorize`, `tender-release`, `transfer-request`, `transfer-status`);
   ERP routes `/pos/payment-reviews*`. Import accepts CREDIT/POINTS/TRANSFER only with a valid authorization/request.
4. Node tests for the rules (limit, lock, idempotent repeat, four-eyes, consumed once, release only unconsumed).

## Slice 2. Native register
1. Rust: tender kinds CREDIT/POINTS/TRANSFER stored with their central id; commit accepts them; receipt labels;
   release queued in the outbox when the cart is voided offline. Command surface count updated with its reason.
2. UI: charge dialog offers the three methods with the disabled reason (offline, Edge, no customer, no permission);
   "Esperando transferencia" hold with refresh; customer picker for credit/points.
3. Lab `tender-lab.mjs` on the real backend; batch stays green.

## Slice 3. ERP screens
"Conciliación" (card + transfers + authorizations without sale) in the POS module, with AirFlow tokens.

## Slice 4. AirFlow on every surface (block C)
React bindings in `@runly/pos-ui`, scoped root; web POS shell and ERP operating screens; customer display; Edge admin;
Ticket Designer; restaurant/comandero/cocina. Browser walkthroughs and screenshots per surface.

## Slice 5. Validation and candidate (block E)
Grouped rebuilds, the full batch, Windows UI, browser walkthroughs, APK on the RunlyPosLab emulator, 0.10 to 0.11 upgrade
(I8), visual matrix, large catalogues; Windows + Android candidate with manifest, hashes and commit; owner test guide.
