# F03-B2: native POS integration with Runly Edge (partial close)

Date: 2026-12-07. Local commits only; nothing pushed, deployed or published.

## What was built

- Server (commit 4b6b00dbb): under an Edge the commerce importer no longer treats a signed envelope as authorization.
  The operator must be a granted user with `pos.sale.create` (`pos.discount.apply` for discounts); every line is
  re-validated against the Edge catalog (price, currency, tax, availability). A stale price answers `PRICE_CHANGED`,
  never silently re-priced. Refunds need operator and supervisor with `pos.return.create`. `verify-edge-commerce`
  C1-C20: 20/20.
- Native runtime (Rust/Tauri): a process-wide Edge mode (set when the device link is an Edge). In it: no stock quotas,
  the register's folio range comes from the Edge, the sale is first a local intent (`PENDING_EDGE`), and only the
  Edge ack (`APPLIED`) turns it into `CONFIRMED_EDGE`. A refused sale becomes `VOIDED` (append-only `sale_void`,
  migration 9) and is excluded from the drawer. A lost reply leaves `PENDING_VERIFICATION`; asking again re-sends the
  same operation id and returns the same result. Printing is deferred until confirmation. New closed commands:
  `edge_sale_commit`, `edge_read` (live availability; shown availability is not a reservation).
- UI: the charge panel says "Venta confirmada por el Edge" only after the ack.
- Labs: `edge-pos-lab.mjs` (two real, independent binaries, real Edge, real PostgreSQL, real wizard) 16 + 8 checks
  PASS: shared stock, last-unit race, price change with an open cart (REVIEW), kill after intent, Edge down and
  restart (same operation, one effect), one keyboard sale from the UI, independent closes, revocation, durable
  inbox events. Measured on the release lab binary, loopback: invoke-to-confirmation p50 84 ms, p95 129 ms (n=15);
  UI Enter-to-confirmed 405 ms in the debug build with Playwright overhead. `edge-lab.mjs` S19a/S19c updated to the
  F03-B behavior (negative HYBRID checks stay in `verify-edge-commerce`).

## Not done (blocks the final criterion)

- Refunds of a sale made by another register: the native refund tables are foreign-keyed to the local `sale`, so a
  register cannot refund a sale it does not hold. Server side works (C-scenarios); native and UI do not.
  Therefore "two real Windows apps sell AND return through the same Edge" is NOT met; selling is.
- Edge history, inventory and local-admin screens in the register UI; PENDING_EDGE recovery list/banner.
- Durable event metadata for F03-C (Edge of origin, authority generation, delegation id) and the inbox-vs-outbox
  decision. The inbox already records every accepted operation durably (state APPLIED, refusals RECONCILE).
- Real browser test of the local admin; physical LAN with two machines (all evidence is single-machine loopback).

## Regressions

PASS: verify-edge-commerce, verify-edge-service, f03a edge-authority tests, till/receipt/refund/commerce/https labs,
edge-pos-lab, cargo `--lib`, eslint on touched files. Not clean:
- `cargo test` integration targets fail to link (LNK1104, executable locked by another process on this machine).
- `pos-lab` E3 (revocation expects `HTTP_410`, receives `REVOKED`): in code not touched by this change; not confirmed
  as pre-existing against an older build.
- `edge-lab` S8 (external connection census): a WebView2 process holds a connection to a Microsoft address; environmental.
- Root `pnpm lint` also scans the git-ignored Rust target folders and fails on generated assets.
- Not run: PostgreSQL POS suite, SDK, offline, migrations check, web build.

## Verdicts

- Server shared authority and importer P0: APTO.
- Native sell through Edge (ack-gated, race, recovery, Edge down): APTO CON CONDICIONES (loopback only).
- Cross-register refunds native, Edge history/admin UI, F03-C event metadata: NO APTO (not built).
- Cierre completo de F03-B: NO APTO. Inicio de F03-C: NO APTO until cross-register refunds and event metadata exist.

## F03-B3 follow-up (2026-12-08)

The cross-register refund, Edge history/admin UI and F03-C event metadata were
built in F03-B3 (`docs/RUNLY_EDGE_F03B3_COMMERCIAL_INTEGRATION_CLOSEOUT.md`).

Regressions listed above:
- `pos-lab` E3: the stable `REVOKED` code is the legitimate contract since F02-F. The expectation was updated; revocation behaviour is unchanged.
- Lint: only the `src-tauri` target dirs are excluded now.
- Pending suites: run, all PASS (including the full migration upgrade, M1–M9).
- `edge-lab` S8 / `edge-pos-lab` B3-19: still open. The WebView2 external TLS connection is not attributed. Commercial operation completes without internet.
