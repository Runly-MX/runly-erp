# Runly POS AirFlow: candidate for the owner's test (closure, Windows + Android)

Candidate `0.11.0-rc.3` (unsigned, NOT production). Built from commit `d5d85be5f` (clean tree). Previous: `0.11.0-rc.2`
(`c806397f5`). Continuity: `docs/RUNLY_POS_AIRFLOW_CLOSURE_LOG.md`.
Spec: `docs/superpowers/specs/2026-12-17-pos-airflow-production-design.md` and the Delivery 2 spec.
Function inventory and parity matrix: `docs/RUNLY_POS_AIRFLOW_PARITY.md`.

## Files

| File | Use |
|---|---|
| `apps/local-runtime/dist/product-0.11.0-rc.3/Runly POS_0.11.0-rc.3_x64-setup.exe` | Windows installer (current user, no admin). SHA-256 `10658d6dbe99027e456a3d0b51353797b2ab370c05e7e75f45180b5b725587de` |
| `apps/local-runtime/dist/product-0.11.0-rc.3/artifacts.json` | SHA-256 of executable and installer, commit, lab-override scan `passed` |
| `apps/local-runtime/src-tauri/gen/android/app/build/outputs/apk/x86_64/debug/app-x86_64-debug.apk` | Android APK, x86_64, debug key (emulator; an arm64 phone needs `build-android.mjs --target aarch64`). SHA-256 `46d10d66f74a8586b5d5b27eca133daa803e547b6144e8e629b0f1e0a8ea189c`, 47693782 bytes |

The product build has no lab UI and loads no remote font, icon or image (SN Pro and the icons are bundled; CSP
`default-src 'self'`). Product photos come only from the linked instance and are cached on the device.

## How to test it

1. Install and open **Runly POS**. Linking follows `docs/RUNLY_POS_WINDOWS_PILOT_GUIDE.md` section 4 (HTTPS
   instance with the POS migrations, a branch, a register with a device folio series, users with PIN).
   Use a test instance or company: the candidate is not authorized for a real store.
2. Choose your name on the cashier screen and type the PIN (keypad or keyboard).
3. The opening card asks for the starting cash: type it and press Enter.
4. Sell: tap tiles (visual mode; product photos appear after the first sync if the products have a cover image)
   or scan/type codes (counter mode, `Mostrador`). Switching modes keeps the sale.
5. Customer (only if the company has POS customer profiles): the person icon in the cart picks a customer; a
   price-group promotion applies and the receipt names the customer.
6. `Cobrar` (F9):
   - Efectivo: amount received or quick amounts, Enter.
   - Tarjeta (only if the company has an enabled card method): the card was charged on the external terminal;
     the register records the approval code and optionally the last four digits. It never processes a card.
   - Mixto: card plus cash; only cash gives change.
   - Crédito / Puntos (customer on the sale, online with the instance, company methods enabled): the instance
     authorizes against the limit or the points; if the sale is cancelled the authorization is released.
   - Transferencia (online): type the reference; the sale waits until another person confirms it in the ERP
     `POS > Conciliación` against the bank, then it is recorded. Not available offline or under an Edge.
7. The confirmation shows change, folio, receipt preview and print. Refunds (F12) return each method by its own
   means (cash handed over, card recorded as a reversal on the external terminal).
8. `Caja` holds movements, count and close, sales, quotes, incidents, print jobs, closes, analytics and devices.
   `Cotizaciones` (online): "Cotizar esta venta" saves the cart as a quote at the instance; "Cobrar" on a quote
   opens a sale whose quoted lines keep the quoted price and cannot be edited; "Actualizar precios" for an expired one.
   Layaways are not on the register: use the ERP POS.
9. `Más` has the theme (light or dark), control size (compact, standard, touch) and light effects.

## Verification on real binaries (2026-12-19, rc.3)

Full batch of 27 labs on the lab build of `d5d85be5f`: all pass except edge-pos B3-19 (instance 10, photo 6, customer 6,
card 8, tender 17, till 31, pos 57, receipt 25, refund 24, scan-engine 35, scale 23, label 17, display 25,
ticket-designer 12, device-hub 21, device-hub-f04b 35, device-hub-integrated 22, commerce 23, commerce-pro 8,
f05c0-pos 45, f05c0-refund 19, shell 14, edge-pos 59/1, edge-hybrid-pos 50, edge-permanent 37, edge-admin-center 6,
visual-matrix 6). Android lab 12/0 on the rc.3 APK in an emulator (Keystore storage, link, offline sales with leased
folios, two restarts, consolidation, camera scanner, phone layout). Rust 185/0. Browser: Conciliación and ERP transfer
modes 12/12, AirFlow surfaces 26/26. Evidence (local, git-ignored): `.artifacts/airflow-e2/`.

## Verification on real binaries (2026-12-18, rc.2)

Full lab batch on the lab build of the same commit (26 labs, all on real Windows binaries, synthetic data, disposable
PostgreSQL): photo, customer, card, till, pos, receipt, refund, scan-engine, scale, label, display, ticket-designer,
device-hub, device-hub-f04b, device-hub-integrated, commerce, commerce-pro, f05c0-pos, f05c0-refund, shell,
edge-pos, edge-hybrid-pos, edge-permanent, edge-admin-center, visual-matrix. All pass except edge-pos B3-19 (see
limits). Highlights:

- visual-matrix-lab: 5000-product catalogue synced in about 3.4 s; ten keyboard scans to cart line, median about
  50 ms; F9/Escape; 48 layouts (1024x768, 1280x800, 1366x768, 1920x1080 x light/dark x compact/standard/touch x
  visual/counter) with no horizontal overflow and Cobrar and the scanner field always visible; after closing and
  reopening, the same open sale, theme, control size and mode.
- photo-lab 6/6 (verified cache, offline restart, tampered entry dropped, revision replaced), customer-lab 6/6
  (minimal data, group promotion, receipt, central link, group change held for review), card-lab (registered card,
  mixed payment, refund per method).
- Real screenshots of both themes: `.artifacts/airflow-e1/batch/shots-*/` and `.artifacts/airflow-e1/matrix/`
  (local, not committed).

Fixes found by this validation and included: supervised recovery reachable from the setup checklist of a revoked
register; unrecorded refund handovers always offered in the till alert; the Caja sheet no longer reopens over the
cart; a sale left ready for payment survives a restart.

## Known limits

- B3-19 (open since F03-B3): the WebView2 runtime itself opens a connection to a Microsoft address; the POS code
  makes none.
- Credit, points, transfers and quotes need the instance online; there is no offline authority for them. No bank
  gateway. Layaways stay in the ERP POS.
- Android was validated on an emulator only (debug key, x86_64). No physical phone, touchscreen, scanner or printer
  was used (labs use the lab sink, simulated readers and an emulated scale).
- The F08 certification blockers stay open: this is not production ready.
