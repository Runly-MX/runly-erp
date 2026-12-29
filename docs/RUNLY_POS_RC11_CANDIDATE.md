# Runly POS 0.11.0-rc.11: candidate

Date: 2026-12-29. Everything in `docs/RUNLY_POS_RC10_CANDIDATE.md` applies; this lists only what changes from rc.10. No migration.
Production and pilot stay **NO APTO**: physical devices are open. B3-19 is closed for a register without a local Edge.

## Changes
- **Register, closing:** closing the window always ends the process, within about 7 s. On rc.9, after the PC slept for 7 hours, the
  window closed and the process stayed with the database lock. The cause of the wait inside the main thread was not identified; the
  guard ends the process whatever it is. `shell-lab` K7 forces a main thread that never returns, K8 opens the register again.
- **Register, empty catalog:** says that no product is on sale at this outlet and what to enable in the catalog.
- **Web, sales:** a sale of an installed register says "caja instalada", with its arrival date only when it took over 5 minutes. It
  used to say "registrada sin conexión" for every one of them. Needs new web images.

## Artifacts (`apps/local-runtime/dist/`, git-ignored, unsigned)
| File | SHA-256 |
|---|---|
| `product-0.11.0-rc.11/Runly POS_0.11.0-rc.11_x64-setup.exe` | `d6a4379c72b50d1b10201ee7a4d70b090e269deee0ea5a3db034f251b13a9ddd` |
| `lab-0.11.0-rc.11/Runly POS LAB_0.11.0-rc.11_x64-setup.exe` (labs only) | `f68ee0a5005ec419dd744d8cf26d8e5597c9acb6a70769df7cf55af91b9ea0a9` |

No Android build: the closing change is Windows only.

## Checks
| Check | Result |
|---|---|
| Register labs: panel, commerce, shell (K7 and K8 included) | pass on the final tree |
| Register lab: till | pass, before the version number changed |
| install-lab rc.9 -> rc.11 (the rc.10 lab installer no longer exists; the store code is the same in rc.10) | pass |
| Web unit tests of the POS | 44 of 44 |
| B3-19 short form, dedicated account, WebView2 of this PC | **PASO**: 2 of 2 out without the rule, 0 of 2 with it (`ERR_NETWORK_ACCESS_DENIED`) |
| Till close of the first real session (rc.10) | expected 2.32, counted 2.32, difference 0 |

That run used a lab build of rc.10. The full form ran later the same day on the rc.11 lab build, as the dedicated account: **PASO** in its
three parts. With the rule on, WebView2 could not leave, the register's own process reached the internet, and it linked, sold with and
without network and delivered both sales. The rule removed itself. Still open there: a sale against a local Edge with the rule on, and the
rule is not installed for daily use on any PC.

Installed over rc.10 on the owner's PC: link and PINs kept, nothing pending, the till close delivered (4 operations accepted, 0 to
review), and the window closes its process.
Not run on rc.11: refund, tender, receipt, relink, setup, scan, Edge and device labs, a real night of sleep, physical devices.

## Public download (2026-12-29)

The Windows installer is published as GitHub prerelease `pos-v0.11.0-rc.11` (same bytes, renamed without spaces; not "Latest").
An anonymous download matched the SHA-256 above. The product page and start guide live in `runly-web` (`/runly-pos`,
`/runly-pos/guia`, commit `171fe56`); the site deploy is the owner's. No Android build is offered. Physical printers, readers
and scales are still untested, and the installer is unsigned.

Defects seen while taking the page captures, open: no thousands separator on register amounts, "Público en general" cut in the
sale header, no "Sin internet" text on the phone layout, mixed date formats, internal Id line in the receipt preview.
