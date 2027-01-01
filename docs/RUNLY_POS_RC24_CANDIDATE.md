# Runly POS 0.11.0-rc.24

Date: 2027-01-01. Production and pilot stay **NO APTO** until physical devices are tested. Replaces rc.23, which was never published;
everything in `RUNLY_POS_RC23_CANDIDATE.md` is included.

## Change

**Notice of a newer version, on Windows and Android.** At start, when the network returns and every 6 hours the register reads
`https://runly.mx/runly-pos/version.json` and compares it with its own version.

- A dot on Más stays while an update is waiting. The note over the products appears only after a moment without a cashier signed in or
  with the till closed, so nothing moves during a sale. "Más tarde" hides the note for a day.
- Más > Actualizaciones checks on demand, shows the steps and opens the download page in the system browser. The page is fixed in the
  code, not taken from the answer. With the kiosk lock on it does not open.
- Nothing is downloaded, installed or sent. A failed check is silent.
- rc.23 and older do not have it: they have to be updated by hand once.

`version.json` comes from `runly-web/src/data/runly-pos-release.ts`. Publish the GitHub release first and deploy the site after: the
deploy is what makes registers announce the version. Never rename the path or its `windows` and `android` keys.

## Checks

| Check | Result |
|---|---|
| `shell-lab`, Windows; new U4 and U5 (dot, note, dialog, later, kiosk, invalid answers) | 20 pass |
| `android-lab`, x86_64 emulator; new A25 (dot, dialog, the browser opens the page) | 27 pass |
| Rust: version comparison and command surface | 3 pass |
| `apksigner`: same final certificate as rc.23; versionCode 1100024 | pass |

Not checked: the real `version.json` (the site is not deployed), the arm64 APK on a device, and the other Windows labs. The Windows
button was tested only with the kiosk lock on, so the browser opening on Windows has not been seen.

## Files (`apps/local-runtime/dist/publicar-rc24/`, git-ignored)

| File | SHA-256 |
|---|---|
| `Runly-POS_0.11.0-rc.24_arm64.apk` (final key, 20,230,199 bytes) | `acd58c167009cb2c4ea1eb9bf0d847c8cad5c7a24da69c078591b1c4c5581f1a` |
| `Runly-POS_0.11.0-rc.24_x64-setup.exe` (unsigned, 5,304,190 bytes) | `edc0ade008bbdc1ca581bc0f0296278af3e90b8450a0ad2e81398048151499b5` |
