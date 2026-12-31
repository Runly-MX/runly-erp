# Runly POS 0.11.0-rc.17: candidate

Date: 2026-12-30. Everything in `docs/RUNLY_POS_RC16_CANDIDATE.md` applies; this lists only what changes from rc.16. Production and
pilot stay **NO APTO**. Not published for download and not installed on the owner's computer: it waits for the night-asleep test on rc.16.

## Changes
- **Cajeros** on the register (Más > Cajeros, Configuración > Cajeros): add someone who already exists in Runly, with a PIN, or take
  them out. Each change asks for an administrator's account and renews the authorization; the instance decides and signs the list.
- **A deactivation in Runly arrives by itself** with the next sync (`people` in the last catalog page). It only takes away; the signed
  grant stays the limit. While a charge or refund is unfinished, the person signed in keeps the register until it ends.
- **Fix:** someone who left the list and still had unsent sales got them rejected (`OPERATOR_NOT_AUTHORIZED`), also after a plain
  renewal. They now stay in `OfflineDevice.users` with `endedAt`, for the import only.
- **Fix:** a PIN of someone no longer listed is refused. A user disabled in the whole instance no longer enters a grant.
- Creating users, roles and passwords stays on the web. No migration.

The instance must be updated first: against an older one, adding or taking out answers "Tu Runly necesita actualizarse". rc.16 and older
registers work with an updated instance as before.

## Artifacts (`apps/local-runtime/dist/`, git-ignored)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.17/Runly POS_0.11.0-rc.17_x64-setup.exe` (unsigned) | `a5f51424dcb4647faa23694255ba1abf3439c995f559244b9b46c2b973d94552` |
| `lab-0.11.0-rc.17/Runly POS LAB_0.11.0-rc.17_x64-setup.exe` (labs only) | `e5b48e9fbecad76077b8a8d3a5d924df225d4b8d55655d762a8b2f1f46616a28` |
| `android-0.11.0-rc.17/Runly-POS-0.11.0-rc.17-pruebas-arm64.apk` (debug key, tests only) | `292af9ac78298e1e52fd440a929ef3913572f12fed7fb791050c6e42f5ca7c77` |

Built from `3dd76746a`.

## Checks
| Check | Result |
|---|---|
| `people-lab.mjs` (new), 5: add, take out with an unsent sale, deactivate and give back, deactivate during a charge, refusals | pass |
| Labs: relink 7, setup 17, till 39, commerce 23, refund 24, company-isolation 8, edge 23, install rc.13 -> rc.17 11 | pass |
| panel 13, shell 18 (same code, before the version number changed) | pass |
| Device service on PostgreSQL 28, commercial import 14, Rust identity, trust and command surface 14 | pass |
| Android lab, x86_64 emulator: 21 | pass |
| edge-pos: 60 of 61 | only B3-19, known; it needs the separate Windows account |

The other labs listed in rc.16 were not repeated. Adding and taking out was not tried through an Edge or on Android, only on Windows
against the central instance.
