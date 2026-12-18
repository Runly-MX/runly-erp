# Runly POS AirFlow: candidate for the owner's test (Deliveries 1-4)

Candidate `0.11.0-rc.2` (unsigned, NOT production). Built from commit `c806397f5`.
Spec: `docs/superpowers/specs/2026-12-17-pos-airflow-production-design.md` and the Delivery 2 spec.
Function inventory and parity matrix: `docs/RUNLY_POS_AIRFLOW_PARITY.md`.

## Files

| File | Use |
|---|---|
| `apps/local-runtime/dist/product-0.11.0-rc.2/Runly POS_0.11.0-rc.2_x64-setup.exe` | Installer (current Windows user, no admin) |
| `apps/local-runtime/dist/product-0.11.0-rc.2/artifacts.json` | SHA-256, commit, lab-override scan `passed` |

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
   price-group promotion applies and the receipt names the customer. Credit and points are not offered.
6. `Cobrar` (F9):
   - Efectivo: amount received or quick amounts, Enter.
   - Tarjeta (only if the company has an enabled card method): the card was charged on the external terminal;
     the register records the approval code and optionally the last four digits. It never processes a card.
   - Mixto: card plus cash; only cash gives change.
   - Transferencia shows "No disponible" (no verifiable confirmation offline).
7. The confirmation shows change, folio, receipt preview and print. Refunds (F12) return each method by its own
   means (cash handed over, card recorded as a reversal on the external terminal).
8. `Caja` holds movements, count and close, sales, incidents, print jobs, closes, analytics and devices.
9. `Más` has the theme (light or dark), control size (compact, standard, touch) and light effects.

## Verification on real binaries (2026-12-18)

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
- Display preferences and the instance URL live in WebView2 storage: a forced kill or power loss can lose them
  (a normal close keeps them). Sales, tills and the journal are in the sealed store and are not affected.
- Card reconciliation list, transfers, customer credit, points and any bank gateway need separate specs and the
  owner's authorization.
- This candidate is the Windows build only. The AirFlow UI was not validated on Android or on a physical
  touchscreen, scanner or printer in this delivery (labs use the lab sink, simulated readers and an emulated scale).
- The F08 certification blockers stay open: this is not production ready.
