# Runly POS 0.11.0-rc.21 (Android test build)

Date: 2026-12-31. Status: **NO APTO** for customers. Android only: the Windows download stays at rc.14 and no rc.21 Windows installer was built.

## Changes

- Android: the app did not know when the phone lost its network. Without `ACCESS_NETWORK_STATE` the WebView always reports
  `navigator.onLine = true`, so the status kept saying "En línea" in airplane mode and sales waited for the next periodic sync
  when the network returned. `build-android.mjs` now adds the permission.
- Android: the receipt buttons no longer show "(Ctrl+P)". Windows keeps the hint.
- Includes rc.19 and rc.20: creating cashiers from the register and the styled dropdowns.
- runly.mx has its own page for the app, `/runly-pos/android`, with captures of this build on the emulator and a fictitious store.

## Checks

| Check | Result |
|---|---|
| `android-lab` on the emulator, with the new A21 (airplane mode on and off) | 22 pass |
| Windows labs for the receipt buttons | `receipt` 25 pass; `edge-pos` 60 pass and the known open B3-19 (WebView2's own connections) |

Not tried: a physical phone, a physical printer, and creating a cashier from Android.

## File

| File | SHA-256 |
|---|---|
| `android-0.11.0-rc.21/Runly-POS-0.11.0-rc.21-pruebas-arm64.apk` (debug key, tests only, 47,141,529 bytes) | `956b37c5e8c024fb189c45224095832584694cb13efa73afea359bedfe477c91` |

Same key as rc.18, higher version code: it installs over it. Published as the prerelease `pos-v0.11.0-rc.21`.
