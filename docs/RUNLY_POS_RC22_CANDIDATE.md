# Runly POS 0.11.0-rc.22

Status: test build. Not fit for production. Date: 2026-12-31.

Comes from the first test on a physical Android phone (rc.21).

## Changes

- First start stayed black. The window was created before the runtime was registered, so the page's first call could be refused and
  nothing asked again. The runtime is now registered first (`create: false` plus an explicit window in `lib.rs`), the page shows a
  start screen and keeps asking until the runtime answers.
- Android: Runly icon in the launcher, the installer and the start screen (`build-android.mjs` copies the set of the ERP app).
- Camera: only the area inside the frame is read. With several codes in view, the ones outside it do not exist for the scanner; inside
  it the nearest to the centre wins. A value is accepted when two reads in a row agree, and counts once until it leaves the frame
  (`ui/scan-area.js`). 1D codes, QR and Data Matrix. Torch button where the phone offers it.
- Android: the system keyboard no longer opens by itself after adding a product, nor over the register's own keypad when charging,
  opening the till or typing the PIN. It opens when the search field is tapped.
- Android: the folded ticket left an empty strip on the right of the sale.
- Sign-in of the administrator with user name or e-mail, without autocorrection. The address is written with or without https.
  The web sign-in already accepted both; its address screen now accepts the address without https too.

The identifier field is not `type=email` on purpose: that type refuses a user name. It asks the phone for the e-mail keyboard instead.

## Checks

| Check | Result |
|---|---|
| `android-lab` on the emulator; new A22 (three codes in view, bar code and QR) and A23 (keyboard only from a tap) | 24 pass |
| Late runtime, 4 s added on purpose | before: black for good; after: start screen, then the wizard |
| Scanner open for a minute, twice | memory levels off and does not grow on reopening |
| Windows labs | card-reader 9, scan-engine 35, relink 7, setup 17, till 39, shell 18, display 25, people 11, receipt 25 pass; edge-pos 60 pass and the known open B3-19 |
| `scan-area.test.mjs` | 3 pass |
| Installing over rc.20 on Windows (`install` lab) | 11 pass |

Not tried on hardware: camera focus, torch, reading printed codes, network or Bluetooth printers.

## Files

| File | SHA-256 |
|---|---|
| `Runly-POS_0.11.0-rc.22_arm64-pruebas.apk` (debug key, tests only, 47,224,601 bytes) | `efa88773b0761d23fe5219e9cae2acf401232ab681502851250672fe9bd5541a` |
| `product-0.11.0-rc.22/Runly POS_0.11.0-rc.22_x64-setup.exe` (unsigned, not public) | `5f537c98e0543b116535193e2aa44f1a230248d42cdf72edcb47f2d43758b29f` |
| `lab-0.11.0-rc.22/Runly POS LAB_0.11.0-rc.22_x64-setup.exe` (labs only) | `b296a0453165f8c86fb0b127549b2ca5fa1b2e06af64d2a58fc7e641dab1b30d` |

The APK keeps the key of rc.18 and later with a higher version code: it installs over them.
