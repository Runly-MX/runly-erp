# Runly POS 0.11.0-rc.7: candidate

Date: 2026-12-28. Runtime tree: `5e9ca8f39`. Local only: nothing was pushed, published or deployed. Production and pilot stay **NO APTO**
for the same reasons as rc.6 (`docs/RUNLY_POS_RC6_CERTIFICATION.md`, section 7).

## What changes from rc.6
- Relinking a revoked register asks for a new folio range; a register already carrying the old one is corrected when it opens.
- The permit to sell can be renewed and a PIN created or replaced from the register. An invalid PIN never links it silently.
- Setup goes back without losing what was typed, says what it will link, and accepts any address copied from the browser.
- Configuration screen: save and load the configuration, start over (refused with unsent sales or an open till), offline help.
- Linking a register creates the "Efectivo" payment method when the company has no cash method at all. Without it the first sale went to
  reconciliation (`NO_CASH_METHOD`). A cash method disabled on purpose is respected. **Needs the API of this same tree on the instance.**
- Plum accent, softer in dark mode; friendlier texts; theme button before signing in.

## Artifacts (`apps/local-runtime/dist/`, git-ignored, unsigned)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.7/Runly POS_0.11.0-rc.7_x64-setup.exe` | `eb70b43ba1c8340a310c893f3568c35c18541ea08ae4e7caeba3a404a563acaf` |
| `android-0.11.0-rc.7/Runly POS_0.11.0-rc.7_arm64-debug.apk` (testing only) | `b2a47eb4e65464b6ca4eef42ae92c452dfa5937158adb0cc059581fdfe75317c` |
| `lab-0.11.0-rc.7/Runly POS LAB_0.11.0-rc.7_x64-setup.exe` (labs only) | `94413a630d7067bc6afe438dfcdfb67a58bd352f33789e3412fda92a1e3d3be5` |

The lab installer of rc.6 kept for update tests was overwritten by a rebuild and removed; the product rc.6 is intact.

## Checks
| Check | Built from | Result |
|---|---|---|
| install-lab rc.5 -> rc.7 (open till and pending sales kept, uninstall, reinstall) | rc.7 installers | 11/11 |
| android-lab on the x86_64 emulator | rc.7 APK | 17/17 |
| setup 17, shell 14, relink 7, instance 10, pos 57, commerce 23, company-isolation 8, two-registers 3 | same UI and Rust tree, version still rc.6 | all pass |
| till 38, receipt 25, refund 24, edge 23, edge-hybrid-pos 50, f05c0-pos 45, f05c0-refund 19, tender 17, customer 6, card 8, commerce-pro 9, ticket-designer 12, scale 23 | same tree, version still rc.6 | all pass |
| https-lab | same tree, version still rc.6 | 19 pass; H14 skipped because the product is installed on this PC |
| edge-pos-lab | same tree, version still rc.6 | 60 pass; B3-19 open (WebView2 outbound traffic), needs the separate Windows account |

Not run on rc.7: edge-permanent, edge-install, signed-update, native, real, 72 h soak, physical devices, and the installed product against a real
instance.
