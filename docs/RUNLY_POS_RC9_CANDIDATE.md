# Runly POS 0.11.0-rc.9: candidate

Date: 2026-12-28. Everything in `docs/RUNLY_POS_RC8_CANDIDATE.md` applies; this lists only what changes from rc.8. Register only: the API
and the web do not change. Production and pilot stay **NO APTO** for the same reasons (`docs/RUNLY_POS_RC6_CERTIFICATION.md`, section 7).

## What changes from rc.8 (owner's review of the installed register)
- The Caja panel closes with X and Esc, always, also while a tool is loading. One tool at a time, with its title and a way back.
- Every tool is a form: label over field, one main action, technical settings folded. Nothing sticks out from 390 px to 1366 px wide.
- A supervisor is chosen by name; nobody types an identifier. A cashier without the permission reads one note in Equipos.
- PIN: the keyboard works without touching the field. After the first sign-in the register knows the length and enters alone.
- Wider dialogs; "Más" lists everything by area. Accents corrected on all visible texts.
- Fixed: products missing after a quick change of cashier; the screen jumping to Conexión by itself (registers with a local server);
  an open tool waiting behind a finished sale.
- Installer: an antivirus that never releases the program made upgrades end with exit 2. After 10 s, and only when the register is not
  running, the old program is moved aside and deleted later.

## Artifacts (`apps/local-runtime/dist/`, git-ignored, unsigned)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.9/Runly POS_0.11.0-rc.9_x64-setup.exe` | `d654a49f7e74f7178274055d8abfc85ac40d2822528dfb115128054a54a34da6` |
| `android-0.11.0-rc.9/Runly POS_0.11.0-rc.9_arm64-debug.apk` (testing only) | `c6828239d191edc20c4f6488b60bff09579e418cc9fc0795864c3ffd800850ef` |
| `lab-0.11.0-rc.9/Runly POS LAB_0.11.0-rc.9_x64-setup.exe` (labs only) | `eda3d5fee98b765b27e0ed916faab209137237f165cd9376a1cc37f61d1d563c` |

## Checks on this tree
| Check | Result |
|---|---|
| panel 11 (new: `scripts/panel-lab.mjs`), setup 17, shell 14, till 38, receipt 25, refund 24, tender 17, relink 7 | all pass |
| pos 57, commerce 23, commerce-pro 9, f05c0-pos 45, f05c0-refund 19, customer 6, card 8, two-registers 3, company-isolation 8, instance 10, visual-matrix 6 | all pass |
| device-hub 21, f04b 35, integrated 22, scan-engine 35, scale 23, label 17, display 25, ticket-designer 12 | all pass |
| edge-hybrid-pos 50, edge-admin-center 6 | all pass |
| edge-pos | 60 pass; only B3-19 fails (known, open) |
| install-lab rc.8 -> rc.9, with the antivirus holding the program | 11/11 |
| android-lab on the x86_64 emulator | 17/17 |
| Lint, privacy, fast CI gates | pass |

Never run: physical devices (printers, drawer, scales, phones), B3-19 with the separate account, this register against the updated instance.
