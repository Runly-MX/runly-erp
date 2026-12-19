# Runly POS AirFlow 0.11.0-rc.4: acceptance corrections

Date: 2026-12-19. Scope: the owner-approved corrections of the rc.3 acceptance (`docs/RUNLY_POS_AIRFLOW_ACCEPTANCE.md`),
no new features. Nothing was pushed, deployed or migrated on a commercial database; no purchase, no firewall change.
B3-19 and the F08 physical certification stay open. Not in scope (unchanged): layaways and restaurant on the native
register, bank gateways.

## Verdict

**Candidate for a new owner review. Not production ready.** Every acceptance defect assigned to rc.4 is fixed and
verified on the rc.4 artifacts listed below (section 7). What stays open is listed in section 8.

| # | rc.3 finding | rc.4 |
|---|---|---|
| A-1 | Catalog sync fails with two or more products without SKU | fixed: local schema v26, verified full/incremental/restart/offline, central and Edge |
| A-2 / I8 | Silent upgrade or uninstall right after closing the register aborts (exit 2); I8 1/3 | fixed: condition-based installer coordination, verified 0.10.0-rc.1 -> 0.11.0-rc.4, I8 3/3, no settle time |
| C0 | Reads just before F8 lost from the charged sale | fixed in rc.3 tree; rc.4 adds C7 (next read erased), C10 (cancel moved reads to another sale), C8 (refused read hidden) |
| Visual | Windows, POS Web, ERP/restaurant, Android, Ticket Designer gaps | fixed per section 5, before/after captures |

## 1. A-1: products without SKU

Cause: the register stored a missing SKU as `""` under `UNIQUE(company_id, sku)`, so a second product without SKU broke
the projection (and a staged incremental update hit the same index).

Fix (`69fab85ac`, contract `26ca2d25f`):
- Migration `026_optional_sku.sql` (schema v26) rebuilds `catalog_item` and `catalog_stage_item`. `sku` is NULL when absent
  (`CHECK (sku IS NULL OR sku <> '')`), existing `''` become NULL, and a partial unique index keeps real SKUs unique.
  The usual pre-upgrade snapshot `store.pre-v26` is taken.
- Projection writes NULL for a missing or blank SKU; no code is invented; the cart, tiles and refunds key on the item id
  (stable product identity).
- The line snapshot contract (`packages/local-identity`) and the central import accept a line without SKU; messages fall
  back to the product name.

Verified:
- Rust store tests: full sync with null, "" and blank SKUs, staged incremental, reopen, and a duplicate real SKU refused
  at `projection_finish` while the previous version keeps serving; v25 -> v26 migration keeps every row (sales,
  documents, catalog, pending ops) and turns `''` into NULL.
- `till-lab` N1b, A1, Y1 (38/38): menu without SKU synced and searchable, sold by tile on the register, receipt total
  430.00, and the central accepts those sales after reconnecting (74 commerce ops, 0 unacknowledged).
- `edge-pos-lab` A1e: two products without SKU sold through the Edge (`CONFIRMED_EDGE`, one paid order, both products).
- The acceptance demo now seeds the cafe menu without SKU.

## 2. C0 family: scan and charge

New lab steps in `till-lab.mjs` (block 12b), run on the rebuilt binaries:

| Step | Checks | Before rc.4 fix | rc.4 |
|---|---|---|---|
| C7 | six reads with repeated codes and F8 with no pause | SK3 counted 3 of 4 (the clear of `#scan` erased the next read) | one prepared sale, SK3 x4, SK4 x2, total = sum of lines |
| C8 | a read during preparation or charge | refused, but the message was hidden by "Venta lista" | refused in sight ("Vuelve a escanearla al terminar"), prepared sale unchanged, no new sale |
| C9 | weight product, F8 right after reading it | OK | F8 waits for the weight; 0.845 kg x 89.90 = 75.97, receipt = screen |
| C10 | cancel the charge (Esc) and keep selling | the sale stayed READY and the next read went to a NEW sale | the same sale returns to editing (`cart_reopen`, refused while a charge attempt is live); the new read joins it; confirmed lines, quantities, taxes and total equal the screen |

`scan-engine-lab` passes; one of three runs showed a 32 s burst outlier in M1 (`burstSameProduct`, normally ~1.4 s) while
a release build was running on the same machine. Recorded as a measurement under load, not approved blind.

## 3. A-2 / I8: installer coordination

Diagnosis (`apps/local-runtime/scripts/rm-probe.ps1`, read-only Restart Manager probe): right after a normal close the
register process is gone, but for ~2.3 s Restart Manager lists an antivirus service ("McAfee Framework Host", a critical
service) holding the released executable. Tauri's "app is running" check takes any holder for the running app, cannot
shut a critical service down, and the silent setup aborts with exit 2. The new installer had no wait at all, and the old
uninstall hook waited a fixed 5 s.

Fix (`299b72b39`, `apps/local-runtime/src-tauri/installer-hooks.nsh`):
- `NSIS_HOOK_PREINSTALL` (new) and `NSIS_HOOK_PREUNINSTALL` wait on the condition: own process no longer listed (up to 5 s;
  one still there is really running and Tauri's check closes it or asks), then no Restart Manager holder of the
  executable (up to 60 s, only reached if something keeps it open). A clean machine pays one poll.
- A named mutex per identifier serializes concurrent installs and uninstalls (released even if the holder dies).
- `shell_update_apply` closes the register after launching the verified installer (handoff).
- `install-lab.mjs` no longer waits for the file or sleeps between closing and installing.

Verified with the lab installers `0.10.0-rc.1` (identifiable earlier artifact, SHA in its artifacts.json) -> `0.11.0-rc.4`:
I0-I10 pass, including I4 (upgrade right after closing, first interrupted, then completed: identity, open till and 5
pending sales kept), I6 (uninstall at the first attempt, store kept), I9 (two silent installs at once: both exit 0),
I10 (forced close, immediate update) and I8 (forced close, immediate uninstall) 3/3, on the first rc.4 lab build and
again on the final lab installer (section 7).

## 4. Coordination limits

- The 60 s ceiling only applies if a foreign process keeps the executable open longer; the setup then reports it as
  before (nothing is overwritten).
- The in-app update path (`shell_update_apply`) is covered by `shell-lab` (authorization) only; the handoff itself was
  not exercised end to end with a signed update package.

## 5. Visual corrections (prototype structure)

Before: `.artifacts/airflow-acceptance/gallery/` (rc.3). After: `.artifacts/airflow-acceptance/gallery-rc4/` (rc.4 tree,
demo restarted from it).

- **Windows register** (`9aa089c95`): product photos on cart lines and on the counter card (verified cache, looked up by
  item id); tiles show the presentation (variant, "por kg", "Pieza") instead of the category and a promotion badge
  ("3 x 2", "-10 %") from the rules in force; the cart line names the rule and shows the original price struck through.
  Visual and counter modes kept. `commerce-pro-lab` P2/P2b.
- **POS Web**: the page never scrolls; catalogue and cart scroll in their own regions; total and Cobrar always in sight
  (desktop, laptop, terminal, tablet); phone layout kept.
- **POS in the ERP and restaurant**: operating screens open in the despejada view (only the POS bar; Comandero goes from
  three bars to two); the regular layout is one click or Esc away. The charge follows the AirFlow structure (method grid
  with credit/points shown and locked without a customer, Recibido, quick amounts, keypad, change, total panel). Payment
  logic, permissions and company preferences unchanged; the rest of the ERP unchanged. `pos-direct-sale-ui` 13/13.
- **Android**: the activity pads its content by system bars, display cutout and keyboard (`build-android.mjs` patches the
  generated activity); the camera is an icon button. `android-lab` A12/A13 portrait and landscape.
- **Ticket Designer**: layout by the width of its area: four columns from 78rem, three (Bloques/Documento switch) from
  60rem, tabs below; the 80 mm preview is whole at 1366 px.

## 6. Commits (local, unpushed)

`69fab85ac` A-1 schema v26 · `26ca2d25f` C7/C8/C10 + SKU-optional contract · `299b72b39` installer coordination ·
`9aa089c95` Windows visual · `e86869c4c` web/ERP/Ticket Designer/Android · `eac99b41e` version 0.11.0-rc.4 ·
`684c90a0e`, `5ed9736c9` lab coverage (A1e, Android safe areas).

## 7. rc.4 artifacts

All from commits on main after `eac99b41e` (version 0.11.0-rc.4). SHA-256 verified against each `artifacts.json`. Unsigned
local candidates. Under `apps/local-runtime/dist/`.

| Artifact | Commit | Tree | SHA-256 |
|---|---|---|---|
| `product-0.11.0-rc.4/Runly POS_0.11.0-rc.4_x64-setup.exe` (5121498 B) | `eac99b41e` | clean | `2a3b50a7726c967331d918eca0630f73ba8e2a9716da678ad6522d4b72645503` |
| `product-0.11.0-rc.4/runly_local_runtime.exe` | `eac99b41e` | clean | `ecd65e0181283010848d7fd2189aabbf7c681dfa495938c267344d617e4fc9d0` |
| `lab-0.11.0-rc.4/Runly POS LAB_0.11.0-rc.4_x64-setup.exe` | `684c90a0e` | clean | `c822f74fe182d91191d9fdc72e8a0c3357b01c64ee8cfe41bb4601a750390737` |
| `lab-0.11.0-rc.4/runly_local_runtime.exe` | `684c90a0e` | clean | `4b0bd19f46fb53947adc309058aeb88bfa82c826cee6b18a0a9b55645b6a9d4f` |
| `android-0.11.0-rc.4/Runly POS_0.11.0-rc.4_x86_64-debug.apk` (versionName 0.11.0-rc.4, versionCode 11000, only `lib/x86_64`) | `eac99b41e` | lab script only | `3a7210bb5b8ad34f2fef2c728530994f0deb588344f1b93450821a1897f0c183` |
| `android-0.11.0-rc.4/Runly POS_0.11.0-rc.4_arm64-debug.apk` (same version, only `lib/arm64-v8a`) | `eac99b41e` | lab script only | `5602154233cd93fb31ab06ac367ead540fc277275abab763d0e4765e7efb76d6` |

`684c90a0e` differs from `eac99b41e` only in lab scripts (no packaged file). The APKs were built while
`edge-pos-lab.mjs` (a lab script, not packaged) was uncommitted. No rc.3 artifact was rebuilt or relabelled; the stale
`dist/lab-0.11.0-rc.3` (a dirty rebuild that kept the rc.3 name) was deleted.

Runs on these artifacts or on the debug build of the same tree (2026-12-19):

| Check | Binary | Result |
|---|---|---|
| install-lab 0.10.0-rc.1 -> 0.11.0-rc.4 (update, close, forced close, concurrency, uninstall, data kept) | final lab installer | I0-I10 pass, I8 3/3 |
| android-lab (Keystore, provisioning, offline sales, restart, consolidation, camera, safe areas portrait/landscape) | x86_64 APK above, emulator | 14/14 |
| till-lab (charge, C7-C10, weight, menu without SKU, central sync) | debug | 38/38 |
| receipt-lab / refund-lab / commerce-lab / display-lab | debug | 25/25, 24/24, 23/23, 25/25 |
| scan-engine-lab / photo-lab / shell-lab / ticket-designer-lab / visual-matrix-lab | debug / release-lab | 35/35, 6/6, 14/14, 12/12, 6/6 |
| commerce-pro-lab (rule badge and name) | debug | 9/9 |
| edge-hybrid-pos-lab | debug | 50/50 |
| edge-pos-lab | debug | 60 pass, 1 fail: **B3-19** (WebView2 non-loopback connection at the final census; open blocker, unchanged). A1e passes |
| pos-direct-sale-ui (ERP POS: setup, sale, AirFlow charge, phone, appointments, close) | rc.4 web, disposable stack | 13/13 |
| Rust store/till/pricing tests, local-identity contracts | - | pass (store 15, till 14, badge 1, contracts 60/60) |

Purchases and printing: receipt-lab and refund-lab print through the lab sink only (never OneNote or nul); no real
purchase was made. Visual matrix: `.artifacts/airflow-acceptance/gallery-rc4/index.html` (125 rc.4 captures next to the
rc.3 ones and the prototype).

## Demo for the review

`node .e2e/pos-acceptance-demo.mjs start` recreates the disposable demo from the current tree (cafe menu without SKU),
`caja` opens the rc.4 lab register linked to it over the lab CA (no public HTTPS, TLS validation intact), `stop`
removes everything it created. It was stopped after the captures.

## 8. Still open

- B3-19 and the F08 physical certification (unchanged).
- ARM64 APK not run on a physical device; x86_64 run on the emulator only.
- Visual gaps not assigned to rc.4 remain as in the rc.3 review: customer display layout, analytics order, dark
  monograms in the ERP grid, per-outlet menu, credit/points methods not creatable from the ERP.
- scan-engine M1 burst measurement is load sensitive (one outlier of three runs).
- Unsigned candidates (Authenticode, update signing, Android release signing belong to F08).

## 9. Owner visual review of rc.4 (2026-12-19): corrections for the next consolidated build

The owner approved the AirFlow direction (Windows register, charge and restaurant screens) and asked for seven
usability corrections only. Done in `384e45fe5` (web) and `01b45f112` (native); no engine, formula, report,
permission or contract change, no new feature, ERP administrative colours untouched.

| # | Finding | Correction |
|---|---|---|
| 1 | Commerce Pro on phones | Quotes and layaways render as cards below 768 px; all actions wrap inside the card. |
| 2 | Price rules on phones | Name (no truncation) and state, then the rule text, then priority and actions on their own row. |
| 3 | ERP chat bubble over controls | `shellLayout.floatingTucked` + `useTuckFloatingChat()` on Commerce Pro (clients, quotes, price rules) and Ticket Designer: the bubble becomes a 16 px edge tab that still opens the chat; elsewhere it is unchanged. |
| 4 | Analytics | Advanced filters fold (closed below 1024 px), KPIs two per row on phones with smaller figures. |
| 5 | Android landscape, link form | Short landscape: left rail and compact totals, ticket lines visible above Cobrar, a tapped line keeps quantity and remove. Link form: label above a full-width field. |
| 6 | Windows sale header | The sale and charge headers show the customer or "Público en general" instead of the internal cart id. |
| 7 | POS Web | The operation bar no longer repeats the POS navigation the independent shell header already carries; product cards and cart monograms follow the AirFlow tile. The ERP POS keeps its own navigation. |

Verification (browser and emulator, not a release artifact):

- `.e2e/pos-acceptance-findings.mjs` on the local demo: 32/32 checks (no horizontal overflow and every action
  inside the viewport on phones, full rule names, tucked bubble covers no control and opens the chat, normal bubble
  elsewhere, KPIs on the first phone screen, one navigation row in POS Web, ERP POS navigation kept), light and dark.
- `android-lab.mjs` on the x86_64 emulator with a debug APK of this tree: 16/16, including the new A14 (stacked
  link form) and A15 (landscape lines, quantity and remove, Cobrar in view).
- Windows captures with a throwaway release-lab build (`0.11.0-preview.1`, deleted afterwards).
- Captures and before/after index: `.artifacts/airflow-acceptance/findings/index.html` (local, git-ignored).

The rc.4 artifacts are unchanged and do not contain these corrections. They must be verified again on the final
artifacts of the next consolidated build. B3-19, F08, signing and physical certification remain open.

Done: verified on 0.11.0-rc.5, see `docs/RUNLY_POS_RC5_CERTIFICATION.md`.
