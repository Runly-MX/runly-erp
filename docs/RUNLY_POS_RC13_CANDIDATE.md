# Runly POS 0.11.0-rc.13: candidate

Date: 2026-12-30. Everything in `docs/RUNLY_POS_RC12_CANDIDATE.md` applies; this lists only what changes from rc.12. No migration.
Production and pilot stay **NO APTO**: physical devices are open.

## Changes
- **Closing after a night asleep:** updating the owner's rc.11 (open since the day before, minimized, after Modern Standby) showed that
  the close request can go unattended while the window is minimized. The window procedure now starts the 7-second exit guard itself
  when Windows asks to close (`watch_close` in `shell_cmd.rs`), whether or not the app loop answers. Not in kiosk.
- **F9 right after a read** was ignored while the product was still entering the sale. It now waits for it, like F8.
- **Search results** show photo, name and price in place (a grid area from the sale lines had displaced them).
- **Setup** marks "puede autorizar" only for people who can really approve (`device.recover`), as the sign-in screen does.
- **Till report:** accents (Abrió, Cerró, Autorizó) and no internal session id (JS reference and Rust port, vectors regenerated).
- **Installer:** Runly POS icon and artwork.

ERP, same date: "Descargar Runly POS" and the video tutorial in Cajas conectadas, the register address without `/api`, folio
suggestions that are not cut mid-word, and plain words for returns of an installed register.

## Artifacts (`apps/local-runtime/dist/`, git-ignored, unsigned)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.13/Runly POS_0.11.0-rc.13_x64-setup.exe` | `68007f79ddd0d65dd2cb571ddbabdb6b679cb7957f3fefb1efdef79c8b4720eb` |
| `lab-0.11.0-rc.13/Runly POS LAB_0.11.0-rc.13_x64-setup.exe` (labs only) | `9a38b8777288f270b6f3fac759ee563de2fd9ffedf9f20f5d42a54076eff163b` |

Built from `cec23a468`. The record says `dirty`: lab scripts and `ui/readiness.js` of another session differ only in line endings or are
not packed. No Android build.

## Checks (on the final rc.13 sources)
| Check | Result |
|---|---|
| Labs: till 39, commerce 23, refund 24, receipt 25, tender 17, relink 7, panel 13, shell 18, setup 17, display 25, scan-engine 35, ticket-designer 12, commerce-pro 9 | pass |
| install-lab rc.12 -> rc.13 | pass, 11 checks |
| Receipt layout: JS reference and Rust port over 32 + 188 vectors | same lines |
| Unit tests: local identity 61, POS UI and lab scripts 19, POS API 94 | pass |

`shell` K9 and K10 cover closing minimized and a close request that never reaches the app.

**Open:** `panel` failed twice, with other labs running, waiting for the charge panel right after opening the till (F9 after a read).
The first time led to the F9 fix; the second happened with it. Twelve later runs passed, seven of them under load. No sale was lost or
charged twice. The lab now prints the screen state if it happens again.

Not run on rc.13: the other Edge and device-hub labs, card, two-registers, company-isolation, photo, label, scale, instance, f05c0,
Android, a real night asleep, physical devices. rc.12 passed the listed ones except physical devices, Android and the night.

## Tutorial
Eight narrated videos (11 minutes) on `runly.mx/runly-pos/guia`, recorded with a disposable demo store shown at `app.runly.mx`. The
Windows warning and the installer windows are redrawn from the real ones; the printer in chapter 7 is a sample name, nothing was printed.
Kit: `.artifacts/pos-tutorial/` (git-ignored): `make.sh <chapter>`, then `publish.py`.
