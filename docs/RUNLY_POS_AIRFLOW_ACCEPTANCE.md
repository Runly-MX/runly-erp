# Runly POS AirFlow 0.11.0-rc.3: visual and functional acceptance

Date: 2026-12-18. Scope: acceptance of candidate `0.11.0-rc.3` (`docs/RUNLY_POS_AIRFLOW_CANDIDATE.md`), no new
development phase. Nothing was pushed, deployed or migrated on a real database; no firewall change.

## Verdict

> Follow-up: the findings below were corrected in 0.11.0-rc.4, see `docs/RUNLY_POS_AIRFLOW_RC4.md`.

**NOT READY TO CERTIFY.** The register is close to the approved prototype and sells correctly, but these block
certification:

| # | Blocker | State |
|---|---|---|
| B3-19 | Kept as certification blocker (unchanged) | open |
| A-1 | Native catalog sync fails when two or more products have no SKU (any cafe menu): the register cannot download the catalog | open, fix proposed (below), needs owner decision (local schema change) |
| A-2 | Upgrade 0.10 -> 0.11 fails if the installer runs within ~2 s after the register closes; I8 1/3 (same as rc.2) | open, not a rc.3 regression |
| A-3 | C0: reads typed right before F8 were lost from the charged sale | **fixed** after rc.3 (`433d1a488`), needs rc.4 |
| A-4 | ERP Ticket Designer editor never loaded ("Cargando diseño..." forever) | **fixed** after rc.3 (`f8349ca07`), web only |
| - | ARM64 APK never run on a physical device | open (owner hardware) |
| - | Visual gaps listed below (POS Web layout is the serious one) | owner decision |

Explicit limitations of this version (kept, not patched): layaways (apartados) and restaurant are not on the native
register; they run in the ERP/web POS. No change that could duplicate cash movements was attempted.

## 1. Disposable demo instance

Local only (`.e2e/` is not tracked). One command starts it, one removes only its own resources:

```
node .e2e/pos-acceptance-demo.mjs start
node .e2e/pos-acceptance-demo.mjs status
node .e2e/pos-acceptance-demo.mjs caja
node .e2e/pos-acceptance-demo.mjs stop
```

`start` boots Supabase in Docker with every current migration (compose project `runly-studio-e2e-*`), the API and a
web build on free ports (never 4010/5173), seeds "Mercado Nogal (demo)" and prints the URLs and accounts. Contents:
24 photographed products from the prototype catalog (two sold by weight), 6 cafe menu items, categories, costs,
promotions (3x2 milk, coffee + bread bundle, wholesale price group), 6 customers with credit and points, cashiers,
supervisor, admin, waiter, kitchen and treasury accounts, a Caja 1 session with 14 sales (cash, card, mixed, credit,
points), a refund, a cancellation, a transfer request, a quote, a layaway, restaurant (8 tables, 2 orders sent to the
kitchen), a Ticket Designer starter design and the web POS on `nogal.pos.localhost`. Device grants are signed with an
ephemeral Ed25519 key passed as `RUNLY_OFFLINE_SIGNING_KEY` (production path; no database key). Images use
`SUPABASE_IMAGE_TRANSFORMS=off`, as the installer configures. `stop` runs `docker compose down --volumes` for its
project only, verifies no container or volume with its label remains, and deletes its folder under
`.artifacts/airflow-acceptance/demo`. Native register PINs: 6 to 12 digits, not all equal (the demo suggests valid ones).

The demo gives the menu items a SKU so the native register can sync (see A-1); to reproduce A-1, create two
products without SKU in Catálogo and sync a register.

## 2. Testing the Windows installer

The product installer (`apps/local-runtime/dist/product-0.11.0-rc.3/Runly POS_0.11.0-rc.3_x64-setup.exe`, SHA-256
`10658d6d...587de`) only trusts HTTPS certificates from public authorities, so it cannot link to the demo's local CA.
Two ways:

1. **Without network changes (recommended):** `node .e2e/pos-acceptance-demo.mjs caja` opens the same register
   (release-lab executable of rc.3, product interface without the lab banner) already pointed at the demo CA, with its
   own data folder that `stop` removes. Link with the address it prints, `marco@nogal.test`, branch "Sucursal Centro",
   register "Caja 2", and give each operator a PIN.
2. **The real installer:** needs the demo API published with a public certificate (for example a tailnet HTTPS name).
   That is an owner decision; it was not done. Then install, link and follow `docs/RUNLY_POS_AIRFLOW_CANDIDATE.md`
   "How to test it". Uninstall from Windows Settings afterwards; data stays in the user profile until removed.

## 3. Gallery of the executed product

`.artifacts/airflow-acceptance/gallery/index.html` (163 captures, each section next to the prototype references,
dashed blue frame). Builders: `.e2e/pos-acceptance-gallery.mjs web` (web surfaces, headless), 
`.e2e/pos-acceptance-native.mjs` (native register against the demo, window without focus, own terminal "Caja 3"),
`.e2e/pos-acceptance-index.mjs`. Prototype references: `node design/pos-airflow/build.mjs && node design/pos-airflow/capture.mjs`.

| Surface | Source | Sizes / themes |
|---|---|---|
| Windows register | rc.3 Rust runtime, product UI, demo catalog | 1920x1080, 1366x768, 1024x768; light/dark; login, open till, sale, counter, charge, Más |
| Windows layout matrix | `visual-matrix-lab` on rc.3 binaries (synthetic catalog) | 4 sizes x 2 themes x 2 modes |
| Android | rc.3 x86_64 APK on emulator | phone (ARM64 untested) |
| POS in ERP, POS Web | demo | 1920, 1366, 1024, phone; light/dark |
| Comandero, Cocina | demo | 1366, 1024, phone; light/dark |
| Analytics, Commerce Pro, Conciliación, Ticket Designer | demo | desktop, laptop, phone; light/dark |
| Customer display | `display-lab` on rc.3 | 800x600 light/dark, states |
| Edge admin | `edge-admin-center-lab` on an Edge lab installer rebuilt from the current tree | 1280x720 |

## 4. Contrast against the prototype

Hierarchy, layout, density and usability, not only colour.

**Windows register (closest to the prototype).** Same structure: rail, search with F2, Visual/Mostrador, category
chips, photo tiles with quantity badge and "Por kg", cart panel, big total, Cobrar F9; the charge layer matches (method
grid incl. Crédito/Puntos, keypad, quick amounts, summary panel). Gaps: cart lines and the counter "last added" card
show monograms even when the product has a photo; tiles show the category instead of size/unit ("500 g", "1 L") and
no promotion badge ("3 x 2"); products without category show the SKU as subtitle; the promotion line says
"Promoción, ahorra..." instead of the rule name and the cart has no struck-through price; no visible customer chip
("Público en general"); the PIN dots show 4 places for a 6 to 12 digit PIN.

**POS in ERP.** Two stacked headers (ERP + POS, ~110 px) before the sale; tiles use a "+" button instead of
tap-to-add with a quantity badge; dark heavy monograms for products without photo (prototype: light icon); every cart
line shows expanded steppers; inverted black total block; Cobrar without F9; the charge dialog is generic (no keypad,
Crédito/Puntos not visible, black change block) versus the split charge panel.

**POS Web (serious).** The whole page scrolls: header, cart title and Cobrar leave the screen even at 1920x1080 and
the cart looks empty at 1366x768. Login uses the ERP marketing login ("Runly ERP"). On phone the header and tabs take
~250 px and the total is shown twice (pill and black block).

**Comandero / Cocina.** Three stacked bars (ERP, POS, table) take ~175 px at 1366x768; the menu grid shows retail
products (catalog is not filtered per outlet); dark monograms. Cocina repeats "Mesa 1" as title and subtitle.

**Analytics (ERP admin, keeps the Runly look by decision).** Filters and tabs fill the first screen; KPIs appear at
the bottom and no chart is visible above the fold at 1366x768 (prototype: KPIs, hourly chart and payment mix first).

**Ticket Designer.** After A-4, the four columns overflow at 1366x768 and the preview is cut on the right.

**Customer display.** The line list sits at the bottom of the screen with ~60 % empty space above; no branding.

**Android.** The status bar overlaps the search field (edge-to-edge insets not applied) and the "Camara" button
covers the search placeholder at phone width.

**Edge admin.** AirFlow tokens and SN Pro apply (with the rebuilt Edge installer); it remains a plain administrative
layout, acceptable for its audience.

Product gaps seen while seeding: credit and points payment methods cannot be created from the ERP (the API accepts
only CASH/CARD/TRANSFER); the catalog has no per-outlet menu.

## 5. C0: scan and charge immediately

Reproduced on rc.3 with two lab steps in `till-lab.mjs`: C0b dispatches two reads and F8 in one task; C0 types two
reads and F8 with no pause. Before: the prepared cart lacked the last reads (they went into a new cart; "La venta ya
esta preparada o suspendida"); the charged amount matched the prepared cart, so money and lines agreed but lines
were lost from the sale. Cause: F8 only awaited the last add, not reads still queued in the Scan Engine or a
suffix-less read waiting for its idle timer. Fix (`433d1a488`): the Scan Engine exposes `idle()`; F8, F9 and the
Cobrar button await it and the add chain; adds run in one chain; a suffix-less read is finished by the next
non-character key; reads arriving while the sale is being prepared are refused as during the charge. After: full
`till-lab` 3 of 3 runs OK (C0b and C0: 3 units, total = sum of lines, nothing refused), `scan-engine-lab` 35/35,
unit tests 13/13, `sync-scan-engine.mjs --check` clean.

## 6. I8 and the 0.10 -> 0.11 upgrade

Executed with `install-lab.mjs` (lab installers 0.10.0-rc.1 -> 0.11.0-rc.3). Runs 1-4: I0-I3 OK, then the silent
rc.3 install exits 2 (old uninstaller fails, the new installer aborts; registry stays at 0.10.0-rc.1; no data lost).
Run 5 with `RUNLY_LAB_UPGRADE_SETTLE_MS=6000` (logged as not a clean pass): I4-I7 OK (orders consolidated once, uninstall
keeps the store, reinstall finds every order once), **I8 FAIL 1/3**, as in rc.2. Isolated diagnosis: an upgrade without
running the app passes; after the register actually ran, upgrading within 1-2 s of closing fails 3/4 even with retry;
waiting 5 s or more passes. A transient lock after exit, same family as I8. Not approved. Proposed fix (not applied):
the new installer waits for the old executable to be unlockable before invoking the old uninstaller, and the in-app
updater waits for the process to exit before launching the installer.

## 7. ARM64 APK

`apps/local-runtime/dist/android-0.11.0-rc.3/Runly POS_0.11.0-rc.3_arm64-debug.apk`, SHA-256
`a2869823dfa419aa3ae139bd2c117a2de0b97315fb4a70b40c763854af591d8e`, 46573385 bytes, versionName 0.11.0-rc.3,
versionCode 11000, only `lib/arm64-v8a`, debug key, from `e99a577d8`. **Not certified: never run on a physical ARM64
device.** The earlier x86_64 "rc.3" APK reported versionName 0.10.0-rc.2 / versionCode 10000 because the base POS config
kept the old version; fixed in `e99a577d8`.

## 8. Versions and working tree

| Artifact | Version | Commit | Note |
|---|---|---|---|
| Product installer + exe | 0.11.0-rc.3 | `d5d85be5f`, clean | SHA matches the candidate doc |
| x86_64 APK (candidate doc) | reports 0.10.0-rc.2 | `d5d85be5f` | mislabelled, see section 7 |
| ARM64 APK | 0.11.0-rc.3 | `e99a577d8`, clean | |
| `dist/lab-0.11.0-rc.3` exe | 0.11.0-rc.3 | rebuilt with the C0 fix before it was committed (`dirty: true`) | used by the demo `caja` and the gallery; Rust identical to rc.3 apart from the version string |
| Edge lab installer | 0.1.0-rc.1 | rebuilt from `c5bd59eec` | the previous one (2026-12-10) predated rc.3: the cited `edge-admin-center-lab 6/0` never ran the AirFlow Edge admin |

Commits of this acceptance (local, unpushed): `e99a577d8` base config version, `433d1a488` C0, `c5bd59eec` install-lab
diagnostics, `f8349ca07` Ticket Designer editor, `6598dde94` edge-admin-center-lab schema count. The rc.3 product
binaries were not rebuilt; the two fixes need an rc.4.

## Proposed fix for A-1 (not applied)

`apps/local-runtime/src-tauri/src/store/projection.rs` stores a missing SKU as `""` and `001_foundation.sql` has
`UNIQUE(company_id, sku)` on `catalog_item` (a staged update is copied into the same table, so it hits the same index). A forward migration replacing it with a
partial unique index `WHERE sku <> ''` (or storing NULL) fixes it; code lookups never search an empty code. Needs a
schema version bump and the labs rebuilt.
