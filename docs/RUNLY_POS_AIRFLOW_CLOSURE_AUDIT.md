# Runly POS AirFlow: closure audit and consolidation

Date: 2026-12-18. Type: verification and consolidation, no new features. No push, deploy, real migration or firewall change.
Evidence legend: **[E]** executed in this audit, **[C]** read in code or git, **[D]** documents only (not re-run).

## 1. Summary

- Nothing was at risk in Git. The 202 untracked files were lab evidence, two B3-19 probe results and one zip. No source,
  migration, test or document was left uncommitted. No staged or modified tracked file, no stash. [E]
- `origin/main` is at `ba78e8891`. The 15 AirFlow commits (`23955b60d`..`407a526bc`) are local only. Everything earlier
  (Commerce Pro, Analytics, independent apps, Delivery 5, F08 local closure) is already on GitHub, so memory and document
  notes that call that work "unpushed" are out of date. [E]
- Candidate `0.11.0-rc.2` is consistent: built from `c806397f5` with a clean tree; SHA-256 on disk equals `artifacts.json`;
  `407a526bc` changes two documents only, so no rebuild is needed. The lab binaries carry the tree identity of the current
  sources (`83b460b8cff9d7d0`), so the final lab batch tested exactly the committed code. [E]
- The last report said the four AirFlow deliveries were complete. Against the approved spec that holds for Windows only:
  the React bindings for the web POS and the POS inside the ERP (Delivery 3) do not exist, and Delivery 4 validated
  Windows only (no Android, web, ERP build with AirFlow). [C]
- One defect matters for a pilot: a register linked to the central instance keeps the instance URL only in WebView2 storage.
  A power cut can wipe it, and then automatic sync stops without any warning while the register keeps selling (section 6, D1). [C]
- Production and pilot: **NO APTO** (unchanged).

## 2. The 202 untracked files

| Path | Files | Class | Decision |
|---|---|---|---|
| `.artifacts/airflow-e1/batch/` logs, `summary.txt`, `shots-*` | 133 | 4. certification evidence (final run 08:49-09:21, the code of `c806397f5`) | kept locally; not committed: logs contain this machine's host name and LAN/VPN addresses |
| `.artifacts/airflow-e1/matrix/` | 22 | 4. evidence of visual-matrix-lab (48 layouts) | kept locally |
| `.artifacts/airflow-e1/{till,till-lab,receipt-lab,card,customer}/` | 42 | 5. regenerable: earlier runs on older code, every file has a same-named successor in `batch/shots-*` | deleted |
| `.artifacts/airflow-e1/batch.sh`, `rebuild.sh` | 2 | 2. reusable lab tooling | committed as `apps/local-runtime/scripts/airflow-batch.sh` and `airflow-rebuild.sh` (relative paths; the summary now counts only `OK`/`FAIL`/`SKIP` step lines: the old count matched the word "FAILED" inside passing steps and showed false failures) |
| `.artifacts/b319-10260-4bf641bc/webview2-containment.json` | 1 | 4. unique evidence: 180 s contained run, accepted | kept locally (raw remote addresses) |
| `.artifacts/b319-21176-e5c6e2ef/webview2-containment.json` | 1 | 4. unique evidence: 780 s contained run, **not accepted** (browser process to a Microsoft address) | kept locally; this is the evidence behind B3-19 staying open |
| `design/pos-airflow/public.zip` | 1 | 5. regenerable: identical file by file to `design/pos-airflow/public/` | deleted |

Class 1 (product code), 3 (documents), 6 (throwaway) and 7 (unknown owner): none among the 202. Ignored files relevant to
the labs and kept: `apps/local-runtime/dist/*`, the `target-pos*` build directories and the top-level `.log` files of
`.artifacts/airflow-e1/` (build and run logs of the candidate). `.artifacts/airflow-e1/` and `.artifacts/b319-*/` are
now ignored so this evidence cannot be committed by accident.

## 3. Candidate 0.11.0-rc.2

| Check | Result |
|---|---|
| Build commit | `c806397f5`, `dirty: false`, `labOverridesScan: passed` [E] |
| Installer SHA-256 | `2de21ab2b2c6b43086ebc8f8541ea73683363bbc873ef1f80bd96fd8b2de7c16` = manifest [E] |
| Executable SHA-256 | `508c280365787e0476f921fd25da50d0180304e3eb1dea65636a66045a1cc491` = manifest [E] |
| Changes after `c806397f5` | `407a526bc`: `RUNLY_POS_AIRFLOW_CANDIDATE.md`, `RUNLY_POS_AIRFLOW_PARITY.md` only. No rebuild [E] |
| Lab binaries vs sources | debug and release-lab preflight match the tree (`83b460b8cff9d7d0`, schema v23) [E] |
| Lab controls in product | build scan passed; the product build has no lab UI per its build script [D]. Not re-inspected inside the binary (assets are embedded compressed) |
| Signature | none (Authenticode and update key pending, owner) |
| Android | last APK is `android-0.10.0-rc.2/app-arm64-debug.apk`, pre-AirFlow. No AirFlow APK exists |

Final lab batch (25 labs, real Windows binaries, synthetic data): 24 without any `FAIL` step; edge-pos 59 OK, 1 FAIL
(the B3-19 census). Re-counted from the logs in this audit [E]; the labs themselves were not re-run.

## 4. Platform status

| Platform | State |
|---|---|
| Windows register | AirFlow candidate 0.11.0-rc.2, unsigned, lab-validated; no physical touchscreen, scanner or printer |
| Android register | runtime and emulator lab exist (0.10.0-rc.2, x86_64 12/12 in Delivery 4); AirFlow never built or run; ARM64 never executed |
| Independent web POS | domains, host guard, restricted shell and kiosk exist and were verified in Delivery 5 [D]; previous Runly look, not AirFlow |
| POS inside the ERP | full online feature set; previous Runly look |
| Edge permanent and hybrid | lab-validated (edge-permanent, edge-hybrid-pos, edge-admin-center green) [D+E logs]; admin center keeps its own UI; native Windows service and signed installer pending |
| Standalone register | covered by the same runtime; sales, tills, refunds, recovery green in labs |

Surface-by-surface and function-by-function matrices: `docs/RUNLY_POS_AIRFLOW_PARITY.md` sections 1-6.

## 5. Commercial gaps (checked in code)

- Cash, registered card and mixed payments: done on the register; refunds per method done (card-lab K1-K7).
- Card means a card already approved on the bank's own terminal: the register records approval code and last four. It never
  processes or reverses money; a card refund is a recorded reversal done on that terminal.
- Transfers: the online engine already accepts `TRANSFER` with a required reference, but captures it at once; it has no
  "pending verification" state. The register blocks transfers. Missing: the verification flow (decision), then the
  register path.
- Credit and points: **the engines exist** (`pos-customer-service.js`: append-only credit book with limit, due days and a
  customer lock; points book with redeem and earn) and the ERP and web POS use them. What is missing is a way for a
  register that is online to ask the central for that authority within the sale (a synchronous, idempotent call plus a
  grant flag). Offline they must stay blocked. No bank gateway is needed.
- Interrupted charges: recovery shown and tested (card-lab K4 after a crash, till-lab). Card reconciliation list: not built
  (needs a forward migration; disposable databases only until authorized).
- Photos (bounded verified cache, Edge keeps monograms) and customers with price groups: done (photo-lab, customer-lab).
  Edge registers never receive customers or card.
- Promotions, discounts, wholesale: shared JS/Rust vectors; shown from engine lines.
- Mandatory and historical printing: receipt-lab R08-W, ticket-designer-lab T6 green.

## 6. Defects and lab findings

| # | Item | Diagnosis | Priority |
|---|---|---|---|
| D1 | Instance URL lost on forced shutdown | Central registers keep it only in `localStorage` (`setup.js:112`, `sync.js:53`); `sync_run` receives it from the UI each time. Empty URL: the heartbeat returns without a message (`sync.js:50`). Sales are safe in the sealed store but stop reaching the central until someone types the URL again. Edge registers are not affected (their base is in the sealed store). Labs miss it because they pass the URL themselves | **P1, blocks pilot** |
| D2 | Theme and control size lost on forced shutdown | same storage; display only | P3 (fixed by the same change as D1) |
| D3 | Labs prove less about reachability | about 40 actions moved from `click()` to `dispatchEvent('click')`, and some steps navigate programmatically (`runlyAirflow.go/closeSheet`): business assertions are unchanged, but those labs no longer prove a button is visible and not covered | P2 |
| D4 | Batch summary showed false failures | grep counted "FAILED" in passing steps | fixed in this audit |
| D5 | Rust integration tests never delete their temp folders | `tests/*.rs` clear the folder before a test, never after: 7,873 folders, 5.0 GiB had piled up | P3 |
| T6 / P2 | Ticket Designer T6 and Device Hub P2 failed in the first AirFlow batch runs | R08: reprint needs `pos.receipts.reprint`; the lab cashier lacks it by design. Labs now reprint as supervisor; the T6 assertion is unchanged (only its diagnostic text grew) | closed (lab fixture) |
| Assertions changed by AirFlow | selectors and labels for the new screens; I3 now reflects card-as-tender; P2 promotion label text | legitimate, no business check removed | closed |
| Pending sales and charges | survive restart (b6a1fe649), interrupted charge after crash (card-lab K4), soak smoke with one forced restart | OK in labs | closed for labs |
| Revoked register recovery | supervised recovery reachable from the setup checklist (b6a1fe649); commerce-lab green | closed for labs |
| B3-19 / S8 | WebView2 browser process opens a direct connection after about 13 min (780 s probe: not accepted; edge-pos census FAIL) | open: OS-level fix (firewall rule for a dedicated account) needs admin and an owner decision |
| I8 | uninstall after forced close, flaky in install-lab only | environment-dependent per Delivery 5; the leftovers that blocked a re-run were deleted in this audit, so install-lab can run again |
| PostgreSQL suites | 303/304 pass, 1 intentional skip; 3 suites were fixed without comparing to an older base [D] | residual |

## 7. Production and pilot blockers

Pilot: D1, B3-19/S8, unsigned installer, no physical hardware test, I8 re-run. Production adds: update signing key pinned,
Authenticode, Play signing, 72 h real offline run, real DNS/TLS, Android on real ARM64 devices, migrations authorized on a
real database, final logo.

## 8. Single finite list until product closure

**A. Local fixes (executable here)**

1. D1+D2: keep the central URL in the sealed identity at provisioning, let the UI fall back to it, warn when sync has no
   destination; lab step with `taskkill /F` then automatic sync.
2. D3: restore real clicks where the screen allows it, or add a reachability check per action in visual-matrix-lab.
3. D5: remove each Rust test folder at the end of the test.
4. React bindings of `@runly/pos-ui`; web POS shell and POS inside the ERP on AirFlow (spec Delivery 3).
5. AirFlow on the customer display and the Edge admin center.
6. Android: build the AirFlow APK and run android-lab on the existing `RunlyPosLab` emulator.
7. Upgrade 0.10.0-rc.2 to 0.11.x and re-run install-lab (I8).
8. New candidate after 1-7, with the full batch (`airflow-rebuild.sh`, `airflow-batch.sh`).

**B. Product decisions (owner)**

1. Credit and points on an online register: spec for the online authority call.
2. Transfers: verification flow (who confirms, and whether the sale closes before that).
3. Card reconciliation list: authorize its forward migration.
4. Register scope: quotes, layaways and restaurant on the native register, or ERP/web only.
5. B3-19: firewall rule with a dedicated Windows account, or accept the documented risk.
6. Bank gateway: in or out of scope.
7. Final POS logo.

**C. Certifications that need the owner's hardware or credentials**

1. Authenticode certificate; Ed25519 update key pinned in `update_sig.rs`; Play account and upload keystore.
2. Physical printers (Epson, Star, CLine), drawer, scanners, scale, customer display, touchscreen.
3. Android phone and tablet (ARM64, camera, Keystore).
4. 72 h real offline run (`soak-72h.mjs`).
5. B3-19 verification as administrator (`RUNLY_POS_B319_ISOLATION.md`).
6. Real DNS/TLS for the POS domains; migrations on a real database; push and deploy.

## 9. Resources

| Resource | Action | Size |
|---|---|---|
| POS Rust test temp folders (`%TEMP%\runly-{store,f02*,f04*,f05*,pay,img,cust,lr-test,cp3a,lab-sink-test}-*-<pid>`) | deleted, none touched in the last hour | 7,873 folders, 5.0 GiB |
| `%LOCALAPPDATA%\mx.runly.pos.lab` (I8 leftover named in Delivery 5) | deleted | 15 MB |
| `target-pos/debug/incremental`, `target/debug/incremental` (compile caches) | deleted; both lab binaries still pass preflight | 6.2 + 7.6 GiB |
| superseded screenshots, `public.zip` | deleted | 4.5 MB + 13 MB |
| `target-pos` (debug, lab preflight), `target-pos-lab`, `target-pos-product`, `target-pos-android` (next APK), `target` (shared with the non-POS runtime and `cargo test`) | kept | 21.8, 9.7, 2.3, 4.7, 23.4 GiB |
| `dist/` candidates: product 0.10.0-rc.2, 0.11.0-rc.1, 0.11.0-rc.2; lab 0.10.0-rc.1/rc.2; Android 0.10.0-rc.2 | kept: current candidate, upgrade sources, I8 re-run | 153 MB |
| `RunlyPosLab` emulator | kept for item A6 | 3.3 GiB |
| Other `%TEMP%\runly-*` (automations, help, proxies, APK checks: other areas) | not touched | about 6 GiB |
| Docker | daemon not running: no container, volume or image of these labs to remove | n/a |
| Lab processes | none running (WebView2 processes belong to other applications) | n/a |

Free space measured by Windows: C: 343.3 to 348.5 GB (+5.0 GiB); D: 311.8 to 325.4 GB (+13.0 GiB).
