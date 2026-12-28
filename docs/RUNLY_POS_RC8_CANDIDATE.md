# Runly POS 0.11.0-rc.8: candidate

Date: 2026-12-28. Runtime tree: `847458550`. Everything in `docs/RUNLY_POS_RC7_CANDIDATE.md` applies; this lists only what changes from rc.7.
Production and pilot stay **NO APTO** for the same reasons (`docs/RUNLY_POS_RC6_CERTIFICATION.md`, section 7).

## What changes from rc.7
- Colours, by owner decision: the AirFlow blue for selection and turquoise for charging are back on the register and are now used on the
  web too (plum withdrawn). A company's own accent still wins. The module icon is one blue.
- The sign-in screen fits short windows and phones with nothing cut or scrolled (14 sizes, 360x640 to 1920x1080, light and dark).
  The smallest window is now 640x560.
- Mandatory printing only asks for what is issued after the rule is turned on (web; the register already worked this way). Editing the
  rule or adding a more specific one keeps what is owed. Needs migration `20270312000000_pos_print_policy_since` and the API of this tree.

## Artifacts (`apps/local-runtime/dist/`, git-ignored, unsigned)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.8/Runly POS_0.11.0-rc.8_x64-setup.exe` | `3d0eb0a5bab6408926cf424b7933c54d27a12a713350c9c52162875d0ac66d43` |
| `android-0.11.0-rc.8/Runly POS_0.11.0-rc.8_arm64-debug.apk` (testing only) | `6e38df9a33a19a96e4a055a7a04c814d9e9fe4f9a7daf04a6635d6fd6775cd17` |
| `lab-0.11.0-rc.8/Runly POS LAB_0.11.0-rc.8_x64-setup.exe` (labs only) | `5a0743ad2fbb39edb9ce75e5c0ed2c8659a0eeb77b97519a0b5245d56999c2ab` |

## Checks on this tree
| Check | Result |
|---|---|
| setup 17, shell 14, relink 7, pos 57, commerce 23, f05c0-pos 45 | all pass |
| install-lab rc.7 -> rc.8 (open till and pending sales kept, uninstall, reinstall) | 11/11 |
| android-lab on the x86_64 emulator | 17/17 |
| Server: sync tests 27/27; print rule and retail receipts 17/17; POS web unit tests 43/43 | pass |
| Web sale by clicks (desktop light and dark, phone), no horizontal overflow | pass |

Not repeated on rc.8 (passed on the rc.7 tree, no code of theirs changed): company-isolation, two-registers, till, receipt, refund, edge*,
tender, customer, card, commerce-pro, ticket-designer, scale, https. Never run: physical devices, B3-19 with the separate account.
