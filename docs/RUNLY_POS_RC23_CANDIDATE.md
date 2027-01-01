# Runly POS 0.11.0-rc.23

Date: 2027-01-01. Production and pilot stay **NO APTO** until physical devices are tested. First Android build signed with the final key.
Not published: the public downloads are still rc.14 (Windows) and rc.22 (Android, debug key).

## Changes

- **Android, final signing key.** `build-android.mjs --aab` now also leaves the same release build as an installable APK. The key lives
  outside the repository, in the owner's user folder. An installed debug build (rc.22 and older) cannot be updated by this one: send
  every sale, uninstall, install, link again. From here on, updates install over it.
- **Sale by weight on phones.** The quantity was asked inside the folded ticket, so nothing appeared. The ticket now opens while the
  quantity is asked and folds back after. Tablets and Windows were not affected by this one.
- **One quantity at a time.** Choosing a second measured product left two rows open, the old one tied to another sale. Opening one now
  closes the other, and a row does not outlive its sale.
- The quantity uses the keypad of the charge, and the system keyboard does not cover it on touch screens. Without a touch screen the
  keypad is hidden.
- **Instance** (needs new images, no migration): `/public/pos/host` answers `data: null` instead of 404 on an ordinary host, and the
  product page no longer says that registers cannot sell by weight offline.

## Checks

| Check | Result |
|---|---|
| `android-lab`, x86_64 emulator; new S1 and A24 (0.850 kg typed offline on the phone, one row, reachable in landscape and at tablet size, central line and stock exact) | 26 pass |
| Signed release on the emulator (x86_64 build of the same commit): starts, restarts, HTTPS to a public site that is not Runly gives the right message | pass |
| `apksigner verify` of the arm64 APK: v2 signature, final certificate; not debuggable | pass |
| Windows labs: f05c0-pos 45, till 39, install rc.22 -> rc.23 11 | pass |
| `pos-host-guard` tests | 8 pass |
| Installed on the owner's computer over rc.22, opens and closes | pass |

The signed release has not been linked to a Runly nor sold anything: the lab needs the debug build. The arm64 APK has not run on a
device. The other Windows labs were not repeated.

## Files (`apps/local-runtime/dist/`, git-ignored), built from `5c3863a73`

| File | SHA-256 |
|---|---|
| `android-0.11.0-rc.23/Runly-POS_0.11.0-rc.23_arm64.apk` (final key, 20,228,427 bytes) | `8647e2868f5cb50915b8f286110c01bd5a5b5c13b0a2cbcd462d9538f245605f` |
| `android-0.11.0-rc.23/Runly POS_0.11.0-rc.23_release.aab` (for Google Play, not uploaded) | `dadfd7f1a20805aeaf1cdc8a8f2c1272513c9377e019c6f72df512248459cc74` |
| `product-0.11.0-rc.23/Runly POS_0.11.0-rc.23_x64-setup.exe` (unsigned) | `1b0b8ddc805067c44346d697e92b826b01ecd4b66755b99b8b6907356aeb9542` |

Signing certificate SHA-256: `55:DF:DF:63:D0:2E:84:14:26:82:E0:D3:73:BB:54:AB:AF:FA:09:06:EF:60:36:7D:87:77:25:46:26:22:FF:20`.
