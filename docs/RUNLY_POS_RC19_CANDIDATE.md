# Runly POS 0.11.0-rc.19: candidate

Date: 2026-12-31. Everything in `docs/RUNLY_POS_RC18_CANDIDATE.md` applies; this lists only what changes. Production and pilot stay
**NO APTO**. Windows only: the public Android test build stays on rc.18 and the Windows download on rc.14.

## Changes
- **Register, Más > Cajeros > Agregar cajero:** besides people who may already sell, an administrator can pick an HR employee or create a
  new person, as Cajero or Supervisor, with their PIN. It is saved in HR and in Punto de venta > Administración > Cajeros. Needs internet and
  `pos.settings.manage`; without it, or on an older instance or an Edge, only the previous choices appear.
- **Instance:** `GET /pos/staff/candidates` answers `personId` and `canCreate`; `POST /pos/staff` answers `personId`. No migration. The two new
  choices appear only once the instance runs this version.
- **Dropdowns** use the platform's customizable select (`appearance: base-select`) in both themes; older WebViews keep the native one.
  Scrollbars are thin everywhere.

## Artifacts (`apps/local-runtime/dist/`, git-ignored), built from `923c2f378`
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.19/Runly POS_0.11.0-rc.19_x64-setup.exe` (unsigned) | `27a7e913c1a5801e65aa96962efb59c28411e361a4265a6ee7b29ab6f4cba56d` |
| `lab-0.11.0-rc.19/Runly POS LAB_0.11.0-rc.19_x64-setup.exe` (labs only) | `873d08c9ebb27b8fda9046cebc842161c0687a4955ae7bcfabe0aa0f1995845e` |

## Checks
| Check | Result |
|---|---|
| people 9 (P8 creates a person, P9 picks one from HR), setup 17, relink 7, printers 35, install rc.18 -> rc.19 11 | pass |
| label 17, customer display 25, refund 24, scale 23, card and transfer 17 (before the last two style lines) | pass |
| POS staff on PostgreSQL, command surface 2, help 16, lint, privacy scan | pass |

Not tried: Android, the case where the person is saved but adding them to the register fails (a second press must not create them
again), the fallback on an older instance, and more than 30 HR employees (only the first 30 are listed, with a notice).
