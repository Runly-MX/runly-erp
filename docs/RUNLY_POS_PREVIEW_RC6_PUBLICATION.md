# Runly POS 0.11.0-rc.6: Preview publication for acceptance testing

Date: 2026-12-19. The software-certified rc.6 candidate (`docs/RUNLY_POS_RC6_CERTIFICATION.md`) is published on a versioned
Preview channel so a tester can run real acceptance tests against the official instance. **Preview is not approval for
commercial use: production and pilot stay NO APTO** (B3-19, F08 and the physical certification are open, section 6).

## 1. Channel and artifacts

GitHub prerelease `pos-v0.11.0-rc.6` on `Runly-MX/runly-erp`, tag at `09ad6b1e9` (the build commit), marked pre-release and
not "Latest", so the ERP desktop/mobile links that use `releases/latest` (`apps/desktop/src/lib/appConfig.js`) still point to v0.2.0.
Page: https://github.com/Runly-MX/runly-erp/releases/tag/pos-v0.11.0-rc.6

Same bytes as `apps/local-runtime/dist/` of the certification; only the names lost their spaces. Not rebuilt. After upload,
each asset was downloaded anonymously and checked with `sha256sum -c` (all OK).

| Asset | Source in `dist/` | Bytes | SHA-256 |
|---|---|---|---|
| `Runly-POS_0.11.0-rc.6_x64-setup.exe` | `product-0.11.0-rc.6/Runly POS_0.11.0-rc.6_x64-setup.exe` (product build, never LAB) | 5120755 | `120426657062627e808dcabe9bf77902e14258efd0bd62ae76e865dc7021d9e0` |
| `Runly-POS_0.11.0-rc.6_arm64-QA-debug.apk` | `android-0.11.0-rc.6/Runly POS_0.11.0-rc.6_arm64-debug.apk` | 46637429 | `a9540b544a5a2cef6a97c49ce2c84453f8a824d6dee970192e05e9d76fb0a829` |
| `Runly-POS_0.11.0-rc.6_x86_64-QA-debug.apk` | `android-0.11.0-rc.6/Runly POS_0.11.0-rc.6_x86_64-debug.apk` | 47763162 | `0dd9266dc65f961a2841cb60aa23ec02f2e9867337ceb58e2403ef94a8e43744` |
| `SHA256SUMS.txt`, `artifacts-windows.json`, `artifacts-android.json` | manifests of the two builds | | |

Signing status as published: Windows installer and executable `NotSigned` (SmartScreen warns), `UPDATE_PUBLIC_KEY` empty (no
automatic updates). The APKs are debug builds with the lab overrides compiled in: QA only, labelled "QA-debug" and "Solo QA"
everywhere; the store build will be the owner-signed AAB and needs this one uninstalled first (different signature).

## 2. runly.mx

`runly-web` `/runly-pos` (product page: platforms, offline operation, central sync, features, peripherals split into technical
support vs physical certification, downloads, linking guide, requirements and limits) and `/runly-pos/pruebas` (the tester's
acceptance guide, no developer tools needed). The site had no Apps/downloads section before; the page lives in the existing
Astro site, linked from Producto and the footer. Release data: `runly-web/src/data/runly-pos-release.ts` (the only file to
change for the next candidate). Captures: AirFlow gallery of the verified candidate (synthetic data, no lab banner).

## 3. Defect fixed for this publication

The register refuses to sell without a DEVICE folio series (readiness check "Folios" is blocking), and the ERP had no screen to
create one: only `POST /pos/commercial/series`, which every lab calls directly. On app.runly.mx the acceptance journey stopped
before the first sale. Fixed in `ee7f5b3b6`: Punto de venta > Administración > Cajas y pagos shows each register's series and
creates the device series (`TerminalFolioSeries.jsx`). Verified on a disposable stack, light and dark (`.e2e/pos-folio-series-ui.mjs`,
8/8). Web/API only: the rc.6 binaries are unchanged. Known text mismatch left in the rc.6 binary: the setup wizard says
"Punto de venta > Folios y cupos"; the real place is "Administración > Cajas y pagos" (the guide says so; fix in the next candidate).

## 4. What app.runly.mx needs (owner)

- New images from a tree that contains `ee7f5b3b6`. The instance runs build `e3f807414228` (2026-12-14, `/api/health`).
- **`RUNLY_OFFLINE_SIGNING_KEY`** in the instance env file (`.env.local`): without it the API answers `KEY_NOT_CONFIGURED`
  and no register can link. Ed25519 PKCS8 DER in base64, generated on the VPS, never copied anywhere else.
- Forward migrations the updater applies (15, between `e3f807414228` and this release; none edited, none drops data):
  `20270220000000_edge_delegation_exact_quantities` (integer -> numeric(14,3) widening, trigger replaced),
  `20270221000000_pos_sale_cancellation`, `20270222000000_pos_print_policy`, `20270223000000_pos_print_exception_sync`,
  `20270224000000_pos_receipt_logo_asset`, `20270301000000_pos_analytics_indexes`, `20270302000000_pos_cost_history`,
  `20270302000100_pos_cost_triggers`, `20270303000000_catalog_price_rules`, `20270304000000_commerce_customers`,
  `20270304000100_commerce_customers_guards`, `20270305000000_layaway_reservations`, `20270306000000_pos_app_domains`,
  `20270307000000_pos_payment_review`, `20270308000000_website_compositions`.

## 5. Verification

| Check | Result |
|---|---|
| `dist/` hashes vs certification table and manifests | identical |
| anonymous download of every asset + `sha256sum -c` | 200, OK x3 |
| CI `Runly-MX/runly-erp` before publishing (`84599280d`) | Quality, Security, UUID, Supabase ownership: success |
| ERP folio series UI (disposable stack, Playwright, light + dark) | 8/8 |
| runly-web `pnpm build`, `pnpm test`, `astro check` | OK, 94/94, 0 errors |
| `/runly-pos` and `/runly-pos/pruebas`, light/dark x 390/1440 px, axe WCAG 2 A/AA | no horizontal overflow; no violation from these pages (the only one is the site-wide chat widget's 11 px grey link, pre-existing) |

## 6. Still open (unchanged by this publication)

B3-19/S8 (WebView2 outbound isolation), the whole F08 list of `docs/RUNLY_POS_RC6_CERTIFICATION.md` section 7 (Authenticode,
production update key, Android release signing and Play, physical printers/drawer/readers/scales/display per model, clean
Windows install, physical offline with Edge, 72 h real offline, domain/DNS/TLS, definitive logo). Runly Edge is not distributed
in this Preview. Production: NO APTO. Pilot: NO APTO.
