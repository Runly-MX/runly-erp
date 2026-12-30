# Runly POS 0.11.0-rc.14: candidate

Date: 2026-12-30. Everything in `docs/RUNLY_POS_RC13_CANDIDATE.md` applies; this lists only what changes from rc.13. No migration.
Production and pilot stay **NO APTO**: physical devices are open.

## Changes
- **Android prints tickets.** Equipos > Impresoras offers Wi-Fi/network cable (address) and Bluetooth (printers already paired in
  Android), the roll width, when to print, a test and Guardar. Same queue, retries and ESC/POS bytes as Windows (`bt_android.rs`).
- **Automatic tickets** work with only a printer assigned to sales; before, they also needed the old general printer (all platforms).
- **Phone on its side:** the search field had 55 px left to type; it now has 136.
- **Camera reader:** full, solid screen with a normal close button.

## Artifacts (`apps/local-runtime/dist/`, git-ignored)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.14/Runly POS_0.11.0-rc.14_x64-setup.exe` (unsigned) | `32f02c0237620fe3cb7730cad703d1d562cf5a60cf4a84b43c6ad5d4b5b34a22` |
| `lab-0.11.0-rc.14/Runly POS LAB_0.11.0-rc.14_x64-setup.exe` (labs only) | `846f19e5deae8b1bb4ec6fa92734dae55790ff782be18f119856c611d27d7de4` |
| `android-0.11.0-rc.14/Runly-POS-0.11.0-rc.14-pruebas-arm64.apk` | `524297b1f4322adadecb58a424d037aef4e635dc4c85891e69d832c89225e2ae` |

The APK is a debug build signed with the debug key: for tests only. A release signed with the final key cannot be installed over it; it
has to be uninstalled first, which erases the register's local data. Send every sale before doing that.

The APK was built again after its lab run to change one help text (the printer address). Windows installers built from `9174cb3a2` (the record says `dirty`: files of another session that differ only in line endings).

## Checks
| Check | Result |
|---|---|
| Android lab, x86_64 emulator: 20 checks, including a network printer set up on screen, its test and an automatic ticket received whole | pass |
| Labs: till 39, commerce 23, refund 24, receipt 25, tender 17, relink 7, panel 13, shell 18, setup 17, display 25, scan-engine 35, ticket-designer 12, commerce-pro 9, device-hub 21, device-hub-f04b 35, customer 6, label 17 | pass |
| install-lab rc.13 -> rc.14 | pass, 11 checks |
| Rust tests of devices, documents, till, payments, refunds, receipts and printing: 76; unit tests: 19 | pass |

Not run on rc.14: Edge labs, card, two-registers, company-isolation, photo, scale, instance, f05c0.

**Open:** the arm64 APK has not run on a real phone; Bluetooth printing has never reached a printer (the emulator has none); physical
printers, drawers, readers and scales; a real night asleep; Windows signing certificate and Android signing key. The intermittent
`panel` failure recorded for rc.13 did not appear in this run; its cause is still unknown.
