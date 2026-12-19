# Runly POS 0.11.0-rc.6: certification candidate for F08

Date: 2026-12-19. rc.6 consolidates the F08 technical preparation (`13c6be862`, `e9da18c5b`) on top of the frozen AirFlow rc.5. It
supersedes rc.5, which does not contain these corrections and is not certified again. Nothing was pushed, deployed, purchased or migrated on a
commercial database; no firewall change. Procedures for the owner: `docs/RUNLY_POS_B319_ISOLATION.md`,
`docs/RUNLY_POS_PHYSICAL_CERTIFICATION_PROCEDURE.md`, `docs/RUNLY_POS_LONG_OFFLINE_F08.md`, `docs/RUNLY_POS_DISTRIBUTION_RUNBOOK.md`.

## Verdict

**Candidate ready for the owner to start B3-19 and the physical certification. Production: NO APTO. Pilot: NO APTO.** Every software check of
section 5 ran on the rc.6 artifacts (or on the debug build of the same tree where the lab requires it). The only failing check is the open
B3-19 census. What remains is section 7 (hardware, credentials, administrator); no further general development stage is needed to start it.

## 1. What rc.6 contains (since rc.5, `559b171cf`)

| Commit | Change | In the product binary |
|---|---|---|
| `13c6be862` | versionCode scheme, release AAB pipeline, optional Authenticode signing, signed-update lab, B3-19 script admin check | one lab-only branch in `shell_update_apply` (behind `LAB_OVERRIDES`, compiled out; verified absent, section 2) |
| `067134c6e` | lab preflight refuses a release-lab binary of another version; signed-update lab from the unsigned candidate | no (scripts) |
| `2fd4f46e0` | version 0.11.0-rc.6 | version only |
| `09ad6b1e9` | `build-pos.mjs`: installer taken by exact name; signature recorded from the installer | no (build script) |
| `d96ef29fe` | `receipt-lab` closes the debug register before copying its store | no (lab) |

No commercial function, screen, engine command, formula, permission or local schema changed (schema v26).

## 2. Artifacts and correspondence

All from commit `09ad6b1e9`, clean tree (`dirty:false`), under `apps/local-runtime/dist/`. Unsigned local candidates, not distributable.
SHA-256 recomputed from disk for every folder of `dist/`: all match their manifests and no folder holds a file its manifest does not list.

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `product-0.11.0-rc.6/Runly POS_0.11.0-rc.6_x64-setup.exe` | 5120755 | `120426657062627e808dcabe9bf77902e14258efd0bd62ae76e865dc7021d9e0` |
| `product-0.11.0-rc.6/runly_local_runtime.exe` | 19221504 | `d92daf6fc79e1af2a405a6c4d22048c1c6ce2ed9d5de9b5da54e6aeb67807ede` |
| `lab-0.11.0-rc.6/Runly POS LAB_0.11.0-rc.6_x64-setup.exe` (labs only) | 5122996 | `b4e5e93bcf3c858804a8fab6d3a3d6776df0907cb21cb3a472f64dd6a12775bd` |
| `lab-0.11.0-rc.6/runly_local_runtime.exe` (labs only) | 19213824 | `53e57e9f891ee7a1db2e95a03f2d37ff57c90a258f1c0040dab6c313ba985453` |
| `android-0.11.0-rc.6/Runly POS_0.11.0-rc.6_x86_64-debug.apk` (only `lib/x86_64`) | 47763162 | `0dd9266dc65f961a2841cb60aa23ec02f2e9867337ceb58e2403ef94a8e43744` |
| `android-0.11.0-rc.6/Runly POS_0.11.0-rc.6_arm64-debug.apk` (only `lib/arm64-v8a`) | 46637429 | `a9540b544a5a2cef6a97c49ce2c84453f8a824d6dee970192e05e9d76fb0a829` |

**Laboratory keys.** Strings scanned: every `RUNLY_LR_*` override, the update-key and silent-installer variables, `.runly-lab-owner`, embedded
certificates, `lab-token`, the lab identifier.
- None in the product executable. `build-pos.mjs` refuses a product build containing any of them, and `RUNLY_LR_UPDATE_SILENT` is now in that list.
- None in either library of the release AAB (arm64-v8a, x86_64).
- The production update key `UPDATE_PUBLIC_KEY` is empty (every update refused until the owner pins one).
- The debug APKs DO contain them. That is expected for a debug build (`debug_assertions`) and is why they are test-only (F08 row 12).

**Lab binaries are the candidate's.** The preflight compares source identities, which do not cover the version, so a throwaway build of the
same tree passed as the candidate. That was the case of the `0.11.1-updlab.2` left in `target-pos-lab` by the previous stage.
- Since `067134c6e`, `build-pos.mjs` writes `runly-build.json` next to the binary.
- The preflight refuses a release-lab binary unless its record (`runly-build.json` or the `artifacts.json` of a `dist/` candidate) carries the
  tree's version and the binary's SHA-256. Tested in `lab-preflight.test.mjs`, and the stale throwaway binary was refused.
- Before the release passes, `target-pos-lab/release` held exactly the rc.6 lab executable (`53e57e9f…`, same as `dist`).
- The debug build (`target-pos`) was rebuilt from the rc.6 tree and matches its identity.

**Defect found while building.** `build-pos.mjs` picked installers with `includes(version)`, so the rc.6 lab candidate first came out with the
throwaway `0.11.0-rc.6.1` installer inside it. Fixed by taking the exact name (`09ad6b1e9`), and the lab and product were rebuilt; the table
above is the rebuild. The same commit records the Authenticode status from the installer: Tauri signs the executable it packs, not
`target/release`, so the earlier rule would have reported a correctly signed build as unsigned.

## 3. Android: versionCode and minified release build

| Check | Result |
|---|---|
| versionCode of the rc.6 APKs (`aapt dump badging`) | 1100006, versionName 0.11.0-rc.6, one ABI per APK |
| update on the emulator: rc.5 APK (11000) then rc.6 APK | `adb install -r` accepted, versionCode 11000 -> 1100006 |
| going back: rc.5 over rc.6 | refused: `INSTALL_FAILED_VERSION_DOWNGRADE` |
| release AAB from the rc.6 tree (`build-android.mjs --aab`, disposable keystore, deleted) | built; `jarsigner -verify`: verified, signer `CN=Runly POS LAB disposable upload`; bundletool manifest: versionCode 1100006, versionName 0.11.0-rc.6; libs arm64-v8a + x86_64 |
| minified release run (universal APK from the AAB, x86_64 emulator) | installs; not debuggable; cold start to the setup wizard; force-stop and second cold start; no panic or fatal in logcat |

The release build cannot be driven by the labs (no WebView debugging), and it accepts only publicly trusted TLS, so linking and selling on it
need a real instance: F08 row 12. The AAB built here was signed with a disposable key and deleted; the distributable AAB is the one the owner
builds with the upload key (F08 row 4).

## 4. Signed update (Windows), on the candidate

`signed-update-lab.mjs`, FROM = the unsigned rc.6 lab candidate, TO = a throwaway `0.11.0-rc.6.1` lab build of the same commit, signed with a
disposable self-signed certificate (current user, removed) and authorized by a disposable Ed25519 update key. The updater under test is the
candidate's own code. Result **6/6, PASS**.
- **S1:** TO signed, a one-byte change reads `HashMismatch`, FROM `NotSigned`.
- **S2:** FROM installed, provisioned over HTTPS, till open, 3 sales pending offline.
- **S3:** refused for a cashier, a changed installer, another key, an edited manifest and the same version.
- **S4:** applied by a supervisor; verified, launched, register left, program replaced.
- **S5:** upgrade reported once; identity, open till and the 3 sales kept.
- **S6:** consolidated once; replaying the update and a signed older version refused.

## 5. Runs on rc.6 (2026-12-19)

Debug = `target-pos/debug` built from the rc.6 tree; release-lab = `dist/lab-0.11.0-rc.6` executable (same bytes in `target-pos-lab/release`).
Printing went to the lab sink only (never OneNote or nul); windows did not take the focus.

| Check | Binary | Result |
|---|---|---|
| install-lab 0.11.0-rc.5 -> 0.11.0-rc.6 (update, close, forced close, concurrency, uninstall, data kept) | lab installers | 11 OK, PASS (I8 3/3) |
| install-lab 0.10.0-rc.1 -> 0.11.0-rc.6 | lab installers | 11 OK, PASS |
| signed-update-lab (section 4) | rc.6 lab candidate -> signed throwaway | 6/6 |
| android-lab (Keystore, provisioning, offline sales, restart, consolidation, camera, safe areas, A14-A16) | rc.6 x86_64 APK, emulator | 17/17 |
| till-lab (release pass) | debug + release-lab | 38/38 |
| receipt-lab (release pass) | debug + release-lab | 25/25 twice after the fix (see below) |
| refund-lab / commerce-lab / commerce-pro-lab | debug | 24/24, 23/23, 9/9 |
| display-lab | debug | 25/25 (first run 24/25 while the emulator loaded the machine: welcome text read before it rendered; passed alone) |
| photo-lab / shell-lab / ticket-designer-lab / visual-matrix-lab | debug / release-lab | 6/6, 14/14, 12/12, 6/6 |
| edge-hybrid-pos-lab | debug | 50/50 |
| edge-pos-lab | debug + release-lab | 60 OK, 1 FAIL: **B3-19** census (open blocker). First run under emulator load also failed P15 (latency p95 560 ms); alone it passed |
| scan-engine-lab, 4 runs (section 6) | provisioning debug, measurement release-lab | 35/35 each |
| Rust tests (`cargo test`, all suites) | rc.6 tree | 189 passed, 0 failed |
| local-identity contracts (`packages/local-identity` tests) | - | 60/60 |
| lab preflight and versionCode tests | - | 6/6 |
| pos-direct-sale-ui (ERP POS: setup, sale, AirFlow charge, phone, appointments, close) | web of this tree, disposable stack | 13/13 |

**receipt-lab defect (lab harness, not product).** Two of the first three runs aborted before the release pass (`ENOENT` copying the store),
and one reached it with print jobs caught in `SENDING`. Cause: the lab relaunched the debug register and copied its live SQLite folder.
Fixed in `d96ef29fe` (close before copying, as `till-lab` does): 2 of 2 runs 25/25 afterwards.

Not repeated on rc.6: the AirFlow visual checks (`pos-acceptance-findings`, 36/36 on rc.5) and the native Windows gallery captures. Since rc.5
no POS interface file changed (`apps/local-runtime/ui`, `packages/pos-ui`, the ERP POS, catalog, Ticket Designer and shell screens); the
only shared component touched is the breadcrumb for `runly.website` pages (another session). Those results are therefore from rc.5, not
from this candidate.

## 6. Scan Engine (rc.6 release-lab, no build or emulator running, CPU about 5 % before the runs)

| Catalog | Run | scan -> cart line p50 / p95 / max (ms) | 50 reads same product |
|---|---|---|---|
| 200 | 1 | 24 / 27 / 29 | 2048 ms (24/s) |
| 200 | 2 | 22 / 27 / 28 | 2038 ms (25/s) |
| 5000 | 1 | 22 / 29 / 33 | 2075 ms (24/s) |
| 5000 | 2 | 24 / 28 / 29 | 2027 ms (25/s) |

No peak; in line with rc.5 (section 4 of its report). Every read added once and in order.

## 7. F08: the single definitive list of open items (owner)

Everything here is the owner's: physical hardware, credentials, purchases or administrator rights. Commands run from the
repository root, in PowerShell unless stated ("Git Bash" for the `openssl ... | base64` pipes). "Admin" = an elevated PowerShell.
Labs (rows 6 and 14) first check the binaries: build the debug register once with `cd apps\local-runtime\src-tauri;
$env:RUNLY_LR_APP_ID = 'runly.pos'; $env:CARGO_TARGET_DIR = 'target-pos'; cargo build` (Rust toolchain) and the lab build with
`node apps/local-runtime/scripts/build-pos.mjs lab`. Nothing in this list was done by the development session.

| # | Item | You can run it yourself | Hardware | Command or procedure | Credentials / admin |
|---|---|---|---|---|---|
| 1 | **B3-19/S8**: block WebView2 outbound traffic for a dedicated Windows account (procedure: `docs/RUNLY_POS_B319_ISOLATION.md`, paths of rc.6) | yes | the register PC (any Windows 10/11) | `docs/RUNLY_POS_B319_ISOLATION.md` steps 1-8: dedicated account, control run WITHOUT the rule (leak visible), `b319-firewall.ps1 -Action Install -User RunlyPOS` (reads every rule back), run WITH the rule (`external=0`), optional WFP audit (event 5157) proving the rule blocks, sale and sync as RunlyPOS, `-Action Revert` | **admin** (account, firewall rules, audit policy) |
| 2 | Authenticode signing of the exe, uninstaller and installer | yes, after buying the certificate | none (a hardware token if the certificate is EV) | import the certificate into `Cert:\CurrentUser\My` (or plug the EV token); `$env:RUNLY_WIN_SIGN_THUMBPRINT = '<thumbprint>'; $env:RUNLY_WIN_SIGN_TIMESTAMP = '<RFC 3161 URL of the CA>'; node apps/local-runtime/scripts/build-pos.mjs product --version <next rc>`; `artifacts.json` must say `signed: true` (status `Valid` on every artifact). Flow verified on rc.6 with a disposable certificate (section 4) | OV/EV code-signing certificate (purchase) |
| 3 | Production update key (Ed25519) | yes | none | Git Bash: `openssl genpkey -algorithm ed25519 -out update-private.pem` (outside the repo); public key: `openssl pkey -in update-private.pem -pubout -outform DER \| tail -c 32 \| base64`; pin it in `UPDATE_PUBLIC_KEY` (`apps/local-runtime/src-tauri/src/update_sig.rs`) and build a NEW candidate; per release, manifest `{"product":"mx.runly.pos","version":"<v>","sha256":"<installer sha256>","minSchema":<n>}` signed with `openssl pkeyutl -sign -inkey update-private.pem -rawin -in manifest.json \| base64`. End-to-end flow verified on rc.6 with disposable keys (section 4) | private key custody |
| 4 | Android release signing and Google Play | yes (scripted; verified on rc.6, section 3) | none | `keytool -genkeypair -keystore <outside the repo>\runly-upload.jks -storetype PKCS12 -alias upload -keyalg RSA -keysize 2048 -validity 10000`; a properties file outside the repo with `storeFile=<absolute path>` and `keyAlias=upload`; `$env:RUNLY_ANDROID_SIGNING = '<properties path>'; $env:RUNLY_ANDROID_STORE_PASSWORD = '...'; $env:RUNLY_ANDROID_KEY_PASSWORD = '...'; node apps/local-runtime/scripts/build-android.mjs --aab --version <next rc>`; upload `dist/android-<v>/Runly POS_<v>_release.aab` to the internal track, then closed, then production | Play developer account (paid), upload keystore |
| 5 | Ticket printers Epson, Star, CLine, **per model** | yes | each printer model, paper; USB, LAN (9100) or Bluetooth/COM | Register > Dispositivos > Impresoras > profile, width, "Ticket de prueba"; rows of `docs/RUNLY_POS_PHYSICAL_CERTIFICATION_PROCEDURE.md` section A | admin only if the maker's driver needs it |
| 6 | GDI printing with several copies against a real spooler | yes | a printer of your own (never OneNote or the Windows default) | `$env:RUNLY_LAB_SPOOLER_PRINTER = '<your printer name>'` then `node apps/local-runtime/scripts/device-hub-f04b-lab.mjs` | none |
| 7 | Cash drawer | yes | drawer with RJ11/RJ12 to the printer (or COM pulse) | procedure section B (opens once per cash sale, not on reprint, manual open asks supervisor, pulse within the drawer manual) | none |
| 8 | Barcode readers and handhelds | yes | USB and Bluetooth readers (keyboard mode); Android handheld with DataWedge if available | procedure section C: 50 reads in a row, read during charge or PIN refused, DataWedge sender verified | none |
| 9 | Scales | yes | serial/USB scale with a documented protocol | procedure section D (stable, unstable, zero, negative, overload, tare, disconnect) | none |
| 10 | Customer display | yes | a second physical monitor | procedure section E | none |
| 11 | Clean Windows install, kiosk and start with Windows | yes | a clean Windows 10/11 PC or test profile | install `product-0.11.0-rc.6/Runly POS_0.11.0-rc.6_x64-setup.exe` (check its SHA-256 above), link, sell offline, forced close, uninstall/reinstall; procedure section F | kiosk/autostart are per user; SmartScreen warning expected while unsigned |
| 12 | Android phone and tablet (ARM64 running, camera, Keystore, battery) | yes | a real Android 8+ phone and tablet, USB cable with debugging enabled | `adb install -r "apps/local-runtime/dist/android-0.11.0-rc.6/Runly POS_0.11.0-rc.6_arm64-debug.apk"`; procedure section G (20 real codes EAN-13/Code 128/QR, low light, forced close, reboot, 8 h battery) | none |
| 13 | Physical offline with Edge | yes | the Windows register plus an Edge machine on the same LAN | procedure section H: cut internet, then the Edge; sell, refund, close shift; restore; check central consolidation | none |
| 14 | 72 h real offline | yes | the PC, awake and on power for 72 h, Docker running | `powercfg /change standby-timeout-ac 0`; `node apps/local-runtime/scripts/soak-72h.mjs start`; `status` / `report` / `stop`; restore standby afterwards. Manual part (refunds, daily close): `docs/RUNLY_POS_LONG_OFFLINE_F08.md` | `powercfg` may need admin on managed PCs |
| 15 | Official domain, DNS and TLS | yes | none | DNS records for the POS domain and business subdomains per `docs/RUNLY_POS_DISTRIBUTION_RUNBOOK.md` section 3; custom domains through Dominios (TXT token) | DNS provider account |
| 16 | Production migrations and deploy | yes | none | backup, `pnpm db:migrate`, `pnpm docker:release`, `./update-local.sh` on each VPS, then publish the installer (runbook section 4) | production database and VPS credentials |
| 17 | Definitive logo | yes | none | replace `apps/local-runtime/src-tauri/icons/` and the web shell brand; rebuild | none |

Row 12 note: the debug APKs are for testing only (they compile the lab overrides in, section 2). Camera, Keystore and battery can be
checked on them; what reaches stores is the release AAB of row 4, so repeat the start-up and a sale on the owner-signed release build
(`bundletool build-apks --mode universal` from that AAB, then `adb install`).
Closed, not part of F08 any more: I8 (installer coordination; 3/3 on rc.5 -> rc.6 and 0.10.0-rc.1 -> rc.6). Product decisions outside F08 (unchanged): layaways and restaurant stay in the ERP/web POS.

Order to lift NO APTO: 1 (B3-19) and 11 first, then 2 and 3 (signed installer and updates), 5-10 for the models actually
used by the pilot store, 13 and 14, then 15 and 16. Pilot entry conditions: `docs/RUNLY_POS_WINDOWS_PILOT_GUIDE.md`.


## 8. Resources kept and removed

Kept for update certification: `dist/` rc.6 (candidate), rc.5 (previous candidate, update path rc.5 -> rc.6), rc.4, `lab-0.10.0-rc.1` and
`product-0.10.0-rc.2`. `target-pos` (debug, needed by the labs of F08 rows 6 and 14), `target-pos-lab` (holds the rc.6 lab binary and its
record) and `target-pos-product`. Evidence (local, git-ignored): `.artifacts/airflow-acceptance/rc6/` (logs of every run, Android
captures) and the B3-19 census of `edge-pos-lab`.
Removed: the throwaway `dist/lab-0.11.0-rc.6.1`, the disposable certificate and keystore, the disposable AAB and its universal APK, the
Android release intermediates (`target-pos-android`, `gen/android/app/build`, `jniLibs`), the emulator and the app on it, the Gradle
daemons and the adb server, and the session's temporary files. No own container, VM, emulator or register process is left running.
