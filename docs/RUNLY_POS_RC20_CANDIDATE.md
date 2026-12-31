# Runly POS 0.11.0-rc.20: candidate

Date: 2026-12-31. Everything in `docs/RUNLY_POS_RC19_CANDIDATE.md` applies; this lists only what changes. Production and pilot stay
**NO APTO**. Windows only; the public downloads do not change.

## Changes
- **Agregar cajero:** "Elegir a alguien" and "Crear persona nueva" are two visible choices; in rc.19 creating was the last entry of the list.
- When the instance is older, or the account may not manage POS settings, the dialog says why creating is unavailable and where to do it.

## Artifacts (`apps/local-runtime/dist/`, git-ignored), built from `8200c2ce8`
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.20/Runly POS_0.11.0-rc.20_x64-setup.exe` (unsigned) | `71a07dc459bda1a4a9bc195253bd9e07feeb6d932f561fa13ea078d0a35aeb8e` |
| `lab-0.11.0-rc.20/Runly POS LAB_0.11.0-rc.20_x64-setup.exe` (labs only) | `163722fa93ffb431cd867b53e4b126ed68c829e602f70c4fcf029cfbff2fe886` |

## Checks
people 11 (P10: saved but not added to the register, pressing again adds the same person once; P11: an instance without the routes),
setup 17, relink 7, install rc.19 -> rc.20 11, manifests 14, lint: pass. The other rc.19 labs were not repeated.
