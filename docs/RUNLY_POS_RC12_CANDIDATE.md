# Runly POS 0.11.0-rc.12: candidate

Date: 2026-12-30. Everything in `docs/RUNLY_POS_RC11_CANDIDATE.md` applies; this lists only what changes from rc.11. No migration.
Production and pilot stay **NO APTO**: physical devices are open.

## Changes
- **Amounts:** thousands separators on every screen of the register and on the customer display. Charging no longer reads the total
  back from the screen text: it uses the plain amount kept beside it.
- **Dates:** one format across the register.
- **Whole texts:** the customer name takes two lines, quick cash buttons wrap, and the phone layout says "Sin internet" with what is
  left to send.
- **Phone:** the "Venta lista para cobro" notice covered the confirm button; it is gone.
- **Receipt:** the internal Id line is no longer printed (JS reference and Rust port, vectors regenerated).
- **Outbound block:** `apps/local-runtime/scripts/Bloqueo fijo.cmd` installs the B3-19 rule from one double click.

## Artifacts (`apps/local-runtime/dist/`, git-ignored, unsigned)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.12/Runly POS_0.11.0-rc.12_x64-setup.exe` | `815212923b67c35dcef01a4cc71255ea9989f75d0310a575d6bd5a0325195262` |
| `lab-0.11.0-rc.12/Runly POS LAB_0.11.0-rc.12_x64-setup.exe` (labs only) | `f9bd03b1a1229ae98c2aa20e40f123781b372b2c9db0c9ff5fc9cf8ce0ef3892` |

No Android build. `airflow-rebuild.sh` empties the lab folder of the current version, installer included: build the installers last.

## Checks (on the rc.12 sources)
| Check | Result |
|---|---|
| Labs: till, commerce, refund, receipt, tender, relink, panel, shell, setup | pass, 181 checks |
| Labs: ticket-designer, scan-engine, customer, commerce-pro, card, two-registers, company-isolation, photo, display, label, scale, instance, f05c0-pos, f05c0-refund | pass |
| Lab: edge-hybrid-pos | pass, 50 checks |
| Lab: edge-pos | 60 pass, 1 fail: the strict B3-19 census. WebView2 opened an outside connection; the lab runs without the firewall rule |
| install-lab rc.9 -> rc.12 (no rc.10 or rc.11 lab installer is kept) | pass, 11 checks |
| Unit tests: local identity, POS UI, lab scripts, POS API | 174 of 174 |

commerce-pro, display and edge-hybrid-pos first failed because their checks compared amounts without the new format; the checks were
updated (`shown` in `lab-ui.mjs`) and the three pass.

Not run: the real install of `Bloqueo fijo.cmd` with elevation (only its Status form), an update from a real rc.11, the remaining Edge
and device-hub labs, a real night of sleep, Android, physical devices.
