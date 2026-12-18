# Runly POS AirFlow: candidate for the owner's test (Delivery 1)

Candidate `0.11.0-rc.1` (unsigned, NOT production). Built from commit `e40fdd926` with a clean tree.
Spec: `docs/superpowers/specs/2026-12-17-pos-airflow-production-design.md`.

## Files

| File | Use |
|---|---|
| `apps/local-runtime/dist/product-0.11.0-rc.1/Runly POS_0.11.0-rc.1_x64-setup.exe` | Installer (current Windows user, no admin) |
| `apps/local-runtime/dist/product-0.11.0-rc.1/artifacts.json` | SHA-256, commit, lab-override scan `passed` |

The product build has no lab UI (verified: no `#prep`/`#devmain`/lab text in `ui-dist`) and loads no remote
font, icon or image (SN Pro and the icons are bundled; CSP `default-src 'self'`).

## How to test it

1. Install and open **Runly POS**. Linking follows `docs/RUNLY_POS_WINDOWS_PILOT_GUIDE.md` section 4 (HTTPS
   instance with the POS migrations, a branch, a register with a device folio series, users with PIN).
   Use a test instance or company: the candidate is not authorized for a real store.
2. Choose your name on the cashier screen and type the PIN (keypad or keyboard).
3. The opening card asks for the starting cash: type it and press Enter.
4. Sell: tap tiles (visual mode) or scan/type codes (counter mode, `Mostrador` at the top). Switching
   modes keeps the sale. Select a line to change quantity, discount or remove it.
5. `Cobrar` (F9): cash only. Card, transfer and mixed show "No disponible" (Delivery 2). Type the amount
   received or use the quick amounts, then confirm with Enter.
6. The confirmation shows the change, folio, receipt preview, and print or reprint.
7. The `Caja` tab holds movements, cash count and close, sales, refund (F12), incidents, print jobs,
   closes, analytics and printer, the same tools as before with the AirFlow look.
8. `Más` has the theme (light or dark), density (compact, standard, touch) and light effects.

## Verification on real binaries (2026-12-17)

- till-lab 31/31 (F8 to confirmed sale in 88 ms median on the UI), pos-lab 57/57, receipt-lab 25/25.
- Real screenshots of the lab binary, both themes: `.artifacts/airflow-e1/till/`, `.artifacts/airflow-e1/receipt-lab/` (local, not committed).

## Known limits of Delivery 1

- Weight and discount entry still use the inline form of the previous UI (dialogs come in later deliveries).
- No product photos yet (monogram tiles); photos and customers belong to Delivery 2.
- The F08 certification blockers stay open: this is not production ready.
