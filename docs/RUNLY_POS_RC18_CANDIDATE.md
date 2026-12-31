# Runly POS 0.11.0-rc.18: candidate

Date: 2026-12-30. Everything in `docs/RUNLY_POS_RC17_CANDIDATE.md` applies; this lists only what changes. Production and pilot stay
**NO APTO**. The Android test build is public (release `pos-v0.11.0-rc.18`, runly.mx/runly-pos/descargar#android). The Windows download
stays on rc.14. Installed on the owner's computer on 2026-12-31, after the night-asleep
test passed on rc.16: 5 h in Modern Standby (Windows power events) with the register open, then it answered, showed the network
available, closed in 0.1 s on the first request and left no WebView2 process behind. No sale was open during the night.

## Changes
- **Instance:** cashiers and supervisors are HR employees flagged in Punto de venta > Administración > Cajeros, without a Runly account
  (spec `docs/superpowers/specs/2026-12-30-pos-staff-from-hr-design.md`). **Migration `20270316000000_pos_staff`** (one new table):
  back up the database before updating.
- A company with active staff offers only them, plus the administrator who connects, when adding people to a register. Users already on a
  register keep working.
- **Register:** only texts change; they now point to that section. rc.17 also accepts staff.
- Not covered: web register, "Cajas por enlace" and stores with an Edge still use Runly users.

## Artifacts (`apps/local-runtime/dist/`, git-ignored), built from `37d1b0679`
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.18/Runly POS_0.11.0-rc.18_x64-setup.exe` (unsigned) | `2f2bae52806bddecdea80f0090cdb6c03003f73308252623b6855f2ba25917a3` |
| `lab-0.11.0-rc.18/Runly POS LAB_0.11.0-rc.18_x64-setup.exe` (labs only) | `f36ad0ca28c88fdd6cd5ceee4f15526148ad7ee41f55e0c0bf5aa0cd49d67f89` |
| `android-0.11.0-rc.18/Runly-POS-0.11.0-rc.18-pruebas-arm64.apk` (debug key, tests only) | `298481c7a862a18cc1ce9fa7c575656114862fc8e32a3807fa58b7daf47b049f` |

## Checks
| Check | Result |
|---|---|
| `scripts/verify-pos-staff.mjs` (new): the section in a browser, full disposable stack with every migration, 8 | pass |
| `people-lab.mjs`, 7: now also an HR employee without account who enters and sells, and is refused once inactive | pass |
| relink 7, setup 17, install rc.13 -> rc.18 11, Android x86_64 emulator 21 | pass |
| Device service on PostgreSQL 29, POS suite 250 of 251 (1 skipped), GitHub checks 4 of 4 | pass |

The first install run aborted (installer exit 2) while two other labs ran register processes; alone it passed. Other rc.17 labs were not
repeated. Staff were not tried on Android, nor on a physical phone.
