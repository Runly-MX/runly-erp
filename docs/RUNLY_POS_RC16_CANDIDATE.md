# Runly POS 0.11.0-rc.16: candidate

Date: 2026-12-30. Everything in `docs/RUNLY_POS_RC15_CANDIDATE.md` applies; this lists only what changes from rc.15. Production and
pilot stay **NO APTO**: physical devices are open. Not published for download: rc.14 stays on the site until a real card terminal is
tried.

## Changes
- **Clip** beside Mercado Pago (server and web, `eba077025`): the register charges the same way with either. Clip takes no request key,
  so a charge without an answer is never sent again: it is withdrawn, or it goes to Conciliación. It has no refund for these charges: the
  money goes back from the Clip account and its authorization is typed. No migration.
- Phone in landscape: the total on one side and the way to pay on the other. Before, "Cancelar cobro" was off the screen while the
  terminal waited.
- "(Enter)" and "(Esc)" are no longer shown on Android.
- "por enviar" turns amber only after a minute, not after every sale.
- Linking says how the tickets will start instead of naming a series.

An rc.16 register works with an instance without this update; only Clip is missing.

## Artifacts (`apps/local-runtime/dist/`, git-ignored)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.16/Runly POS_0.11.0-rc.16_x64-setup.exe` (unsigned) | `874f77a0579952cef3cdca14155872979447153a86d8232205728df06286c3bc` |
| `lab-0.11.0-rc.16/Runly POS LAB_0.11.0-rc.16_x64-setup.exe` (labs only) | `3d8743fc4a4f009d87285d5b0cad075c17ff3a36fb735a6199881faf1766055c` |
| `android-0.11.0-rc.16/Runly-POS-0.11.0-rc.16-pruebas-arm64.apk` (debug key, tests only) | `10ed0f2fdb5fc9a93d6407afe901555bb4b8e6dce2713a88ebd374b6bd91577b` |

Built from `29345dd9c`.

## Checks
| Check | Result |
|---|---|
| Android lab, x86_64 emulator: 21 checks, now with a charge on a simulated terminal in both positions | pass |
| Card terminals on PostgreSQL, simulated providers: 13 (3 for Clip) | pass |
| Web, both companies, 1280 and 390 px: 6 steps | pass |
| Labs: till 39, commerce 23, refund 24, receipt 25, tender 17, card 8, card-reader 9, relink 7, panel 13, shell 18, setup 17, display 25, scan-engine 35, ticket-designer 12, commerce-pro 9, device-hub 21, device-hub-f04b 35, label 17, company-isolation 8, two-registers 3, photo 6, scale 23 | pass |
| customer 6 | failed once in parallel (the lab read the total before it was painted); then 3 of 3 alone, and the lab now waits for it |
| install-lab rc.13 -> rc.16: 11 | pass |
| edge-install 11, with Edge lab installers rebuilt from the current tree | pass |

Run on rc.15 or on an earlier build of rc.16, not on the final binary: edge 23, edge-permanent 37, edge-admin-center 6, edge-hybrid-pos 50,
device-hub-integrated 22, instance 10, f05c0-pos 45, f05c0-refund 19: pass. edge-pos 60 of 61: only B3-19 with a local Edge fails (known,
open). https 19 of 20: H14 is skipped on a computer that has the real register. edge-install and edge-admin-center share one lab
install: run them one after the other. The full server POS suite (152 on rc.15) and the Rust tests were not repeated: no Rust changed.

**Open:** no real Clip or Mercado Pago account, nor a physical terminal, has been used: only simulators written from their
documentation. Clip has no test mode. Everything else open in rc.15 stays open.
