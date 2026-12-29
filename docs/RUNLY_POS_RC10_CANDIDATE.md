# Runly POS 0.11.0-rc.10: candidate

Date: 2026-12-28. Everything in `docs/RUNLY_POS_RC9_CANDIDATE.md` applies; this lists only what changes from rc.9. The API and the web
change too, with one forward migration (`20270314000000_pos_station_removal`). Production and pilot stay **NO APTO** for the same reasons.

## Register
- **Fixed, money:** on a slow computer, the same product read twice in a row could lose a piece: the second code was erased while the
  first was still being added. Present in rc.9. `till-lab` step C7b reproduces it on every run (3 of 6 pieces before the fix, 6 of 6 after).
- The company logo and accent arrive with the receipt profile and stay without internet. Not on registers linked to a local Edge server.
- Singular and plural texts.

## Web register and API
- **Fixed, money:** a reader faster than the network lost or joined codes. Reads now wait in a queue; one that is refused is named.
- Enter charges from the moment the dialog opens; a barcode read into the cash field is refused, not charged.
- Kitchen stations, modifier groups and options can be deleted. Enter creates one floor plan, not two.
- Tickets print the time of the outlet. Tickets issued before this version keep UTC, labelled.
- Phone layouts of the table order, tabs and account statement; clearer texts; a register that belongs to a device says so.

## Artifacts (`apps/local-runtime/dist/`, git-ignored, unsigned)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.10/Runly POS_0.11.0-rc.10_x64-setup.exe` | `af22bdacf8f8cdc4961f043da53f537a0d2a8f1402db821fb1714d16a8d97790` |
| `android-0.11.0-rc.10/Runly POS_0.11.0-rc.10_arm64-debug.apk` (testing only) | `3995614c1cf034c4ae46315fa07907c71a76fa288cf0c3eb13e2b6272d5c6bdd` |
| `lab-0.11.0-rc.10/Runly POS LAB_0.11.0-rc.10_x64-setup.exe` (labs only) | `111eb6a912a1a53eef48c86a5f3e43aab84b5f73d271a372b44515734eed9e67` |

## Checks
| Check | Result |
|---|---|
| Register labs: panel, till, refund, commerce, scan-engine | pass on the final tree |
| Register labs: setup, shell, tender, receipt, relink | pass, before the lost-piece fix in `ui/pos.js` |
| install-lab rc.9 -> rc.10 | pass |
| Database on the real schema: deletion, analytics, receipts, retail phase 3 | pass |
| Web in a browser with 500 ms of added delay: 6 fast reads, unknown code, read outside the field, refused add | pass |
| Web in a browser: charge with Enter, floor plan, table order, reconciliation, analytics, kitchen without permission | pass |

Not run on rc.10: Edge and device labs, two registers, the Android emulator (the APK was only built), B3-19
(`apps/local-runtime/scripts/Prueba de bloqueo.cmd`), physical devices. With several labs
at once, till step C7 failed once: that is the lost piece above.

## First real use (2026-12-29)
Installed over rc.9 on the owner's PC: link, PINs and data kept. Against the updated real instance (API build `7d9d854e317a`):

| Step | Result |
|---|---|
| Open the till with a fund of 0 | accepted by the server in about a minute |
| Cash sale | accepted in 30 s, nothing to review |
| Cash sale with the interface offline, held 62 s (one sending cycle) | stayed pending, accepted 2 s after reconnecting |

"Offline" was emulated in the WebView: the cable was not pulled. Acceptance was read on the register (acknowledged, nothing rejected
or to review), not in the ERP screens. The till close was not run.

Open findings:
- rc.9, open for about 11 hours: closing it destroyed the window but the process stayed, idle, and had to be ended by hand before
  installing. rc.10 closes at once when just opened; not checked after hours. While such a process lives it holds the database lock.
- An outlet without sellable products shows "wait for the sync" although the sync is complete; it should say that no product is on
  sale at this outlet and where to enable it.
