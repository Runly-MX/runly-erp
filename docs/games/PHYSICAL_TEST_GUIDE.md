# Runly Games: physical test guide (iPhone and Android)

Short guide for the device pass that emulation cannot replace. Nothing here is approved until it is done on real
phones; record results in the table at the end and copy them into `MIRAI_ORBIT.md` (release checklist).

## 1. Reach the test build from the phone (private, no public exposure)

Runly needs a secure context: over plain `http://<LAN-IP>` the browser has no `crypto.randomUUID` and the app stops
at login with "Ocurrió un error inesperado" (verified 2026-12-08 with a production build served on the LAN IP). So a
plain LAN address does not work; use one of these private routes. Nothing is published to the internet and login is
the normal Runly login with the E2E test user (never a personal account).

Common to both: a production build (`pnpm build:web`, or an existing `dist`) served by `vite preview` and a private
API on 4090. The build's `/runtime-config.js` (loaded before the app) sets the API without rebuilding:

```
window.__RUNLY_RUNTIME_CONFIG__ = { RUNLY_API_URL: 'http://localhost:4090' };
```

**Android (USB, no network exposure).** `localhost` is a secure context, so forward both ports over USB:

1. Enable USB debugging on the phone, connect it, accept the prompt.
2. On the PC: start the API (`RUNLY_API_PORT=4090 node apps/api/src/index.js`) and the preview
   (`npx vite preview --outDir <dist> --port 5291 --strictPort`), both on localhost.
3. Forward: `adb reverse tcp:5291 tcp:5291` and `adb reverse tcp:4090 tcp:4090`.
4. In Chrome on the phone open `http://localhost:5291/`.

**iPhone (HTTPS inside the tailnet).** iOS has no port forwarding, so it needs a real HTTPS origin:

1. Owner approval is required to enable `tailscale serve` on this PC (not done yet).
2. Serve the preview and the API over HTTPS in the tailnet only (no Funnel), give the build a runtime config whose
   `RUNLY_API_URL` is the API's tailnet HTTPS address, and start the API with that address in `RUNLY_API_URL`: the
   admin API only answers on known hostnames (website origin guard), and this setting is how a host is allowed, not a
   code change.
3. On the iPhone, with Tailscale connected, open the preview's `https://<pc>.<tailnet>.ts.net` address.

Alternative for both phones: the owner's staging or production instance after an authorized deploy.

Stop the API, the preview and any `adb reverse`/`tailscale serve` when done; they are not meant to stay running.

## 2. What to check

Use an iPhone with Safari (iOS 17 or newer) and an Android phone with Chrome; add one low-end Android if available.
Open Home, then the games catalog, then MirAI Orbit.

| # | Area | Steps | Expected |
|---|------|-------|----------|
| 1 | Audio, MP3 fallback | Turn sound on in Orbit, play a run, capture a planet, lose. On iPhone also flip the silent switch. | Music and effects play; no silence or crackle. Safari gets MP3 or Ogg (whichever `canPlayType` picks); the silent switch mutes as for other web audio. |
| 2 | Back gesture | During a run swipe Back (Android button/gesture, iPhone edge swipe). Swipe again. In the menu swipe Back. Open the wardrobe and swipe Back. | First Back pauses the run, the next ones keep the game open (pause card stays). In the menu Back returns to the catalog. In the wardrobe Back closes only the wardrobe. Never leaves Runly. |
| 3 | Safe areas | Play on a phone with a notch or Dynamic Island, portrait. | HUD (score, energy, pause, sound) and menu buttons sit clear of the notch and the home bar. |
| 4 | Orientation | Rotate to landscape during a run and back. | The run pauses or keeps going without a broken layout; the canvas fills the screen with no stretched art. |
| 5 | Performance | Play two minutes. On the low-end phone too. | Smooth motion; if the phone is slow the art may soften (lower tier) but input never lags. No heating warning. |
| 6 | Suspend and resume | During a run go to the home screen, wait 10 s, return. Lock the phone and unlock. Receive a call or notification if possible. | The run is paused on return; sound does not play while away; Continue resumes from the same state. |
| 7 | Customization | Open Personalizar, change suit and accessory, play. Reopen the app. | The chosen look shows in the menu and the run, and persists after reopening. Home's MirAI wardrobe (Vestidor) still opens and saves. |
| 8 | Gravitational captures | Release near a planet several times, including a perfect capture. | MirAI is pulled into orbit smoothly; a perfect capture gives the short camera punch and feedback; no jump or freeze. |
| 9 | Record | Beat the record, then open the catalog. | New-record card on defeat; the catalog shows "Tu récord: N". |
| 10 | Exit and return to Home | From pause choose "Volver a los juegos", close the catalog. Then open Saltos and play a few jumps. | Back on Home with nothing stuck (no dark overlay, scroll works). Saltos plays as before. |

## 3. Record results

| Device / OS / browser | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| iPhone ... / iOS ... / Safari | | | | | | | | | | | |
| Android ... / ... / Chrome | | | | | | | | | | | |
| Low-end Android ... | | | | | | | | | | | |

Mark a cell only after doing it on that device. A failure needs a short description and, if possible, a screen
recording.
