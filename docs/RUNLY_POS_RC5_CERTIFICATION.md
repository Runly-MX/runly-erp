# Runly POS 0.11.0-rc.5: consolidated certification report

Date: 2026-12-19. AirFlow design and implementation are closed (frozen, `docs/RUNLY_POS_AIRFLOW_PARITY.md` section 7).
rc.5 is the consolidated candidate after the owner's visual review of rc.4. Nothing was pushed, deployed, purchased or
migrated on a commercial database; no firewall change. The rc.4 artifacts were not modified or renamed.

## Verdict

**Candidate ready for product certification. Production: NO APTO. Pilot: NO APTO.** Every software check below passes on
the final rc.5 artifacts (or on the debug build of the same commit where a lab requires it). B3-19/S8 and the F08 physical
and credential items (section 6) stay open; neither production nor pilot can be declared while they are open.

## 1. What rc.5 contains

Since rc.4 (`eac99b41e`): the seven corrections of the owner's visual review (`384e45fe5` web, `01b45f112` native,
`docs/RUNLY_POS_AIRFLOW_RC4.md` section 9) and two closing adjustments in `731c25d42`:

- ERP POS Analítica: the chat bubble folds to a 16 px edge tab (same mechanism as Commerce Pro and Ticket Designer); it
  still opens the chat and covers no KPI.
- Native register, short landscape (Android): a long customer name is cut by default; a tap on the sale header shows it
  whole (another tap folds it); ticket lines and Cobrar keep their space. Long names are not required to fit permanently.

`559b171cf` sets the version to 0.11.0-rc.5. No engine command, formula, permission, contract or local schema changed
(local schema stays v26).

## 2. Artifacts and correspondence

All built from commit `559b171cf` with a clean tree (`dirty:false` in each `artifacts.json`). Under
`apps/local-runtime/dist/`. Unsigned local candidates, not distributable. SHA-256 recomputed from disk: all match their manifest.

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `product-0.11.0-rc.5/Runly POS_0.11.0-rc.5_x64-setup.exe` | 5121440 | `9c78a13e7961d4d1fa1e385aa047aa040c5ee2ccee02a469434810032176192d` |
| `product-0.11.0-rc.5/runly_local_runtime.exe` | 19221504 | `7aa10d29b738969a7620a31565f1fc9d1283db3abe715e5845015d93e4c4c20b` |
| `lab-0.11.0-rc.5/Runly POS LAB_0.11.0-rc.5_x64-setup.exe` (labs only) | 5123079 | `1a5804fe3e74055fb348ef2654f358c131b30de0513643b84729e6e17b985d5d` |
| `lab-0.11.0-rc.5/runly_local_runtime.exe` (labs only) | 19213824 | `94ec855446a863cbba45f6124f1eae3d0061c025e8e6f84be3b5c8622c479e3c` |
| `android-0.11.0-rc.5/Runly POS_0.11.0-rc.5_x86_64-debug.apk` (only `lib/x86_64`) | 47763158 | `ede416eb66deba5fcb8aab81d95b42f4a62b4df8c162a8fdf8fdabdd5ed849a6` |
| `android-0.11.0-rc.5/Runly POS_0.11.0-rc.5_arm64-debug.apk` (only `lib/arm64-v8a`) | 46637425 | `237a24924ad0023b350d9efd1624a914d902c5d57853bda8993ef4b6b53f1f24` |

- APKs: versionName 0.11.0-rc.5 (read with `aapt`), versionCode 11000 (same as rc.4; see the distribution runbook),
  signed with the debug key only.
- The release-lab binary that `target-pos-lab/release` holds is byte-identical to the lab artifact above (same SHA-256),
  so the release passes of the labs ran the final artifact.
- After `559b171cf` only `30300b24b` (lab script `scan-engine-lab.mjs`, not packaged) and documentation changed.
- rc.4 artifacts verified intact against their manifests (`docs/RUNLY_POS_AIRFLOW_RC4.md` section 7).

## 3. Runs on the final artifacts (2026-12-19)

| Check | Binary | Result |
|---|---|---|
| install-lab 0.11.0-rc.4 -> 0.11.0-rc.5 (update, close, forced close, concurrency, uninstall, data kept) | rc.4 and rc.5 lab installers | I0-I10 pass, I8 3/3 |
| install-lab 0.10.0-rc.1 -> 0.11.0-rc.5 | lab installers | 11 OK, PASS |
| android-lab (Keystore, provisioning, offline sales, restart, consolidation, camera, safe areas, A14 link form, A15 landscape lines, A16 full customer name on tap) | rc.5 x86_64 APK, emulator | 17/17 |
| till-lab (charge, C7-C10, weight, menu without SKU, central sync; release pass) | debug + rc.5 release-lab | 38/38 |
| receipt-lab (release pass) / refund-lab / commerce-lab / commerce-pro-lab | debug + rc.5 release-lab / debug | 25/25, 24/24, 23/23, 9/9 |
| scan-engine-lab, 6 runs (section 4) | provisioning debug, measurement rc.5 release-lab | 35/35 each |
| pos-direct-sale-ui (ERP POS: setup, sale, AirFlow charge, phone, appointments, close) | web of `559b171cf`, disposable stack | 13/13 |
| pos-acceptance-findings (visual review checks plus Analítica bubble: tucked, covers no KPI, opens the chat), light and dark | web of `559b171cf`, disposable demo | 36/36 |

Printing went to the lab sink only (never OneNote or nul; commerce-pro Z1: no OneNote process started). Labs ran with
disposable data and windows that do not take the focus. Logs: `.artifacts/airflow-acceptance/rc5-*.log` (local, git-ignored).

## 4. Scan Engine measurement under representative load

Conditions: no build running (the leftover Gradle daemons of the Android builds were stopped; CPU about 13 % before the runs),
measurement pass on the rc.5 release-lab binary, simulated keyboard injection (physical reader timing is F08). Three runs with
the lab's default catalog (200 products, comparable with rc.4) and three with 5000 products (`LAB_PRODUCTS=5000`).

| Catalog | Run | scan -> cart line p50 / p95 / max (ms) | exact code add p50 / p95 / max (ms) | 50 reads same product | 16 distinct reads |
|---|---|---|---|---|---|
| 200 | 1 | 22 / 27 / 27 | 7 / 9 / 9 | 2003 ms (25/s) | 713 ms |
| 200 | 2 | 19 / 26 / 26 | 7 / 8 / 9 | 1794 ms (28/s) | 719 ms |
| 200 | 3 | 20 / 27 / 29 | 8 / 9 / 9 | 1799 ms (28/s) | 707 ms |
| 5000 | 1 | 22 / 26 / 31 | 7 / 9 / 9 | 2006 ms (25/s) | 658 ms |
| 5000 | 2 | 23 / 28 / 30 | 7 / 8 / 9 | 1967 ms (25/s) | 717 ms |
| 5000 | 3 | 18 / 21 / 21 | 6 / 7 / 7 | 1620 ms (31/s) | 605 ms |

No peak: the worst single read was 31 ms and the worst 50-read burst 2.0 s. The 32 s burst outlier of rc.4 (recorded while a
release build ran on the same machine) did not reappear, which supports that it came from the concurrent build. A catalog 25
times larger does not change latency. Burst times are about 0.3-0.6 s above the "normal ~1.4 s" noted for rc.4; every read was
added once, in order, in all runs.

## 5. Not executed in software

- edge-pos-lab, edge-hybrid-pos-lab, display-lab, photo-lab, shell-lab, ticket-designer-lab and visual-matrix-lab were not
  repeated on rc.5: rc.5 changes no engine or Edge code; their last results (rc.4) stand, including the B3-19 census failure.
- Native Windows gallery captures were not retaken on rc.5 (the Windows header change was captured in the visual review).
- GDI against a real Windows spooler, ESC/POS against a physical printer, 72 h real offline: F08.

## 6. F08: the single definitive list of open items

Everything here is the owner's: physical hardware, credentials, purchases or administrator rights. Commands run from the
repository root, in PowerShell unless stated ("Git Bash" for the `openssl ... | base64` pipes). "Admin" = an elevated PowerShell.
Labs (rows 6 and 14) first check the binaries: build the debug register once with `cd apps\local-runtime\src-tauri;
$env:RUNLY_LR_APP_ID = 'runly.pos'; $env:CARGO_TARGET_DIR = 'target-pos'; cargo build` (Rust toolchain) and the lab build with
`node apps/local-runtime/scripts/build-pos.mjs lab`. Nothing in this list was done by the development session.

| # | Item | You can run it yourself | Hardware | Command or procedure | Credentials / admin |
|---|---|---|---|---|---|
| 1 | **B3-19/S8**: block WebView2 outbound traffic for a dedicated Windows account | yes | the register PC (any Windows 10/11) | `net user RunlyPOS * /add`; `powershell -ExecutionPolicy Bypass -File apps\local-runtime\scripts\b319-firewall.ps1 -Action Install -User RunlyPOS`; `-Action Status`; then, logged in as RunlyPOS, install rc.5, leave it idle 15 min and run `node apps\local-runtime\scripts\webview2-containment-proof.mjs <exe> <exe> 900` with `PROOF_SKIP_BASELINE=1`; one control run without the rule; revert with `-Action Revert`. Full steps and acceptance: `docs/RUNLY_POS_B319_ISOLATION.md` | **admin** (account and firewall rules) |
| 2 | Authenticode signing of the exe and installer | yes, after buying the certificate | none (a hardware token if the certificate is EV) | `signtool sign /fd SHA256 /tr <timestamp-url> /td SHA256 /a <file>` then `signtool verify /pa <file>` (Windows SDK) | OV/EV code-signing certificate (purchase) |
| 3 | Production update key (Ed25519) | yes | none | Git Bash: `openssl genpkey -algorithm ed25519 -out update-private.pem` (keep it outside the repo); public key: `openssl pkey -in update-private.pem -pubout -outform DER \| tail -c 32 \| base64`; pin it in `UPDATE_PUBLIC_KEY` (`apps/local-runtime/src-tauri/src/update_sig.rs`) and rebuild; sign each manifest with `openssl pkeyutl -sign -inkey update-private.pem -rawin -in manifest.json \| base64` | private key custody |
| 4 | Android release signing and Google Play | partly: keystore yes; the release AAB build is **not scripted yet** (`build-android.mjs` builds debug APKs only) | none | `keytool -genkeypair -v -keystore runly-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload`; Play Console: internal track, then closed, then production; derive a strictly increasing versionCode per AAB | Play developer account (paid), upload keystore |
| 5 | Ticket printers Epson, Star, CLine, **per model** | yes | each printer model, paper; USB, LAN (9100) or Bluetooth/COM | Register > Dispositivos > Impresoras > profile, width, "Ticket de prueba"; rows of `docs/RUNLY_POS_PHYSICAL_CERTIFICATION_PROCEDURE.md` section A | admin only if the maker's driver needs it |
| 6 | GDI printing with several copies against a real spooler | yes | a printer of your own (never OneNote or the Windows default) | `$env:RUNLY_LAB_SPOOLER_PRINTER = '<your printer name>'` then `node apps/local-runtime/scripts/device-hub-f04b-lab.mjs` | none |
| 7 | Cash drawer | yes | drawer with RJ11/RJ12 to the printer (or COM pulse) | procedure section B (opens once per cash sale, not on reprint, manual open asks supervisor, pulse within the drawer manual) | none |
| 8 | Barcode readers and handhelds | yes | USB and Bluetooth readers (keyboard mode); Android handheld with DataWedge if available | procedure section C: 50 reads in a row, read during charge or PIN refused, DataWedge sender verified | none |
| 9 | Scales | yes | serial/USB scale with a documented protocol | procedure section D (stable, unstable, zero, negative, overload, tare, disconnect) | none |
| 10 | Customer display | yes | a second physical monitor | procedure section E | none |
| 11 | Clean Windows install, kiosk and start with Windows | yes | a clean Windows 10/11 PC or test profile | install `product-0.11.0-rc.5/Runly POS_0.11.0-rc.5_x64-setup.exe` (check its SHA-256 above), link, sell offline, forced close, uninstall/reinstall; procedure section F | kiosk/autostart are per user; SmartScreen warning expected while unsigned |
| 12 | Android phone and tablet (ARM64 running, camera, Keystore, battery) | yes | a real Android 8+ phone and tablet, USB cable with debugging enabled | `adb install -r "apps/local-runtime/dist/android-0.11.0-rc.5/Runly POS_0.11.0-rc.5_arm64-debug.apk"`; procedure section G (20 real codes EAN-13/Code 128/QR, low light, forced close, reboot, 8 h battery) | none |
| 13 | Physical offline with Edge | yes | the Windows register plus an Edge machine on the same LAN | procedure section H: cut internet, then the Edge; sell, refund, close shift; restore; check central consolidation | none |
| 14 | 72 h real offline | yes | the PC, awake and on power for 72 h, Docker running | `powercfg /change standby-timeout-ac 0`; `node apps/local-runtime/scripts/soak-72h.mjs start`; `status` / `report` / `stop`; restore standby afterwards. Manual part (refunds, daily close): `docs/RUNLY_POS_LONG_OFFLINE_F08.md` | `powercfg` may need admin on managed PCs |
| 15 | Official domain, DNS and TLS | yes | none | DNS records for the POS domain and business subdomains per `docs/RUNLY_POS_DISTRIBUTION_RUNBOOK.md` section 3; custom domains through Dominios (TXT token) | DNS provider account |
| 16 | Production migrations and deploy | yes | none | backup, `pnpm db:migrate`, `pnpm docker:release`, `./update-local.sh` on each VPS, then publish the installer (runbook section 4) | production database and VPS credentials |
| 17 | Definitive logo | yes | none | replace `apps/local-runtime/src-tauri/icons/` and the web shell brand; rebuild | none |

Closed since the E5 report, not part of F08 any more: I8 (installer coordination since rc.4; 3/3 on rc.4 -> rc.5 and
0.10.0-rc.1 -> rc.5). Product decisions outside F08 (unchanged): layaways and restaurant stay in the ERP/web POS.

Order to lift NO APTO: 1 (B3-19) and 11 first, then 2 and 3 (signed installer and updates), 5-10 for the models actually
used by the pilot store, 13 and 14, then 15 and 16. Pilot entry conditions: `docs/RUNLY_POS_WINDOWS_PILOT_GUIDE.md`.


## 7. Resources kept and removed

Kept: `dist/` rc.5 (product, lab, android) as the candidate; rc.4 (product, lab, android, untouched) and `lab-0.10.0-rc.1`
for update certification; `product-0.10.0-rc.2` as the last pre-AirFlow product. `target-pos` (debug, required by the lab
preflight of F08 rows 6 and 14), `target-pos-lab` and `target-pos-product` for rebuilds. Evidence (local, git-ignored):
`.artifacts/airflow-acceptance/` (rc.5 logs, Android captures, findings captures, rc.3/rc.4 galleries, the rc.4 review ZIP)
and the B3-19 census evidence of the E5 and rc.4 runs.
Removed: `dist/product-0.11.0-rc.3` (superseded, NOT READY candidate), `target-pos-android` and the Gradle outputs of
`gen/android/app/build` (intermediate; the APKs are in `dist/`), lab screenshot and data folders under `%TEMP%`, the
idle Gradle daemons. The demo stack, the emulator and every lab stack were stopped and removed; no own container, VM,
emulator or register process is left running.
