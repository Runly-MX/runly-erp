# Runly POS 0.11.0-rc.15: candidate

Date: 2026-12-30. Everything in `docs/RUNLY_POS_RC14_CANDIDATE.md` applies; this lists only what changes from rc.14. Production and
pilot stay **NO APTO**: physical devices are open. Not published for download: rc.14 stays on the site until a real card terminal is
tried.

## Changes
- **Charging on a connected card terminal** (Mercado Pago Point): the amount travels to the terminal, its answer is recorded alone and
  the sale is ready to close. While it waits, the sale can be neither closed nor left. A lost answer or a restart picks up the same
  charge. Two cards in one sale are two charges.
- **Refunds to that card** without typing anything: checked by the register first, returned by the instance, then recorded.
- A card removed by a supervisor goes back to its card. If that fails, it stays in Conciliación, in Runly.
- Any other terminal, an instance without this update, an Edge or no connection: the approval is typed, as before.

The instance needs the migration `20270315000000_pos_card_terminals` (three new tables). An rc.15 register works with an instance that does
not have it; it only lacks the terminal. Design: `docs/superpowers/specs/2026-12-30-pos-card-terminals-design.md`.

## Artifacts (`apps/local-runtime/dist/`, git-ignored)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.15/Runly POS_0.11.0-rc.15_x64-setup.exe` (unsigned) | `335060519ef62eb85bba73d4aafdfe2f3e5c1c8a61e7c57f5d7f93dbe0afb4f0` |
| `lab-0.11.0-rc.15/Runly POS LAB_0.11.0-rc.15_x64-setup.exe` (labs only) | `c0fed49f8f6b67c4b738b368b08581d2a529a17cc16ea7e26a069fde5f71076f` |
| `android-0.11.0-rc.15/Runly-POS-0.11.0-rc.15-pruebas-arm64.apk` (debug key, tests only) | `71c610066a8f1c6d3091a17cc91e8d643326263ff2f28174676b36d67e981133` |

Built from `ad9b2c0c3`.

## Checks
| Check | Result |
|---|---|
| card-reader lab (new), with a simulated provider: 9 checks | pass |
| Labs: till 39, commerce 23, refund 24, receipt 25, tender 17, card 8, relink 7, panel 13, shell 18, setup 17, display 25, scan-engine 35, ticket-designer 12, commerce-pro 9, device-hub 21, device-hub-f04b 35, customer 6, label 17, company-isolation 8 | pass |
| Android lab, x86_64 emulator: 20 checks (none charges on a terminal) | pass |
| install-lab rc.13 -> rc.15: 11 checks (the rc.14 lab installer no longer exists) | pass |
| Rust tests of the register: 195 | pass |
| Server, on PostgreSQL: 152 POS tests, 10 of them for card terminals | pass |
| Web register, administration, refund and Conciliación in a browser, 1280 and 390 px: 5 steps | pass |

The Rust tests first failed to link several times (LNK1104, the new test files were in use while many were linked at once); they were
built with less load and then run whole.

**Open:** a real Mercado Pago account, its own virtual terminal and a physical Point have never been used: only a simulator written from
its documentation. Charging on a terminal has not been tried on Android. Not run: Edge labs, two-registers, photo, scale, instance, f05c0. Everything
open in rc.14 stays open.
