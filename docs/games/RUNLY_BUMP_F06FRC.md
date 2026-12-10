# Runly Bump F06-FRC: Founder Readiness, Physical Device Lab and Release Candidate

Date: 2026-12-10. Branch: `main`, local commits only. Nothing was pushed, published or deployed.

**Status: technical candidate, NOT APPROVED. Founder Preview stays off.** This phase prepares the physical tests the
owner runs. It does not replace them. No art, music or effect file was modified, re-encoded or added.

Owner instructions: `docs/games/START-PHYSICAL-TESTS.md`.

## 0. Summary

| Item | Result |
|---|---|
| Closing audit | 93 pinned asset files match their recorded SHA-256; no asset changed since F06-AFI; no unpinned file |
| WebKit `/health` message | classified: expected cancellation that WebKit reports as an access-control error during a full page navigation started by the test; reproduced deterministically; not a product defect; harness now attributes it precisely (section 2) |
| E2E isolation | disposable lab: own Postgres, Supabase, API and web on 127.0.0.1, three exclusive accounts in one lab company; isolation check 21/21 |
| Physical device lab | `scripts/bump-device-lab.mjs start/stop/status`; phones over `tailscale serve` (run by the owner) |
| Diagnostics panel | lab only, closed by default, 2 Hz; graphics, simulation, multiplayer, audio; 20 s output recording |
| JSON export | `runly-bump-lab-session/1`; automatic values apart from the tester's notes; no secrets |
| Sudden death | reproducible under the real rules: 5 seeds (4 players) and 3 seeds (8 players), each replayed to the same tick and state hash |
| Founder Preview | **off, not approved** |

## 1. Closing audit

**Integrity (hashes, no re-extraction):** `sha256sum -c` over the five `SOURCE.sha256` files under
`apps/desktop/src/assets/games/bump/`:

| File | Entries | Failures |
|---|---|---|
| `SOURCE.sha256` (characters, arena, sky, manifests) | 28 | 0 |
| `brand/SOURCE.sha256` | 23 | 0 |
| `fx/SOURCE.sha256` | 8 | 0 |
| `audio/SOURCE.sha256` (A09 loops) | 6 | 0 |
| `audio/sfx/SOURCE.sha256` (A08 cues) | 28 | 0 |

- `git diff 07c933fe2 HEAD -- apps/desktop/src/assets/games/bump` is empty: no asset changed in this phase.
- Every file in that tree, except `SOURCE.sha256`, `PROVENANCE.json` and notes, has a pin.
- A01-A10 are complete (`RUNLY_BUMP_ART_INVENTORY.md`). No media was imported.

**Concurrent work:** another session changes Edge/POS/local-runtime files (`apps/local-runtime/**`, `apps/edge-dist/**`,
`.artifacts/**`, `docs/RUNLY_EDGE_RUNBOOKS.md`). None of them was staged, edited or reverted here.

**Real blockers to a controlled physical test (before this phase):**
1. No reachable HTTPS environment for phones that is separate from the dev API and real data. Solved by the device lab
   (section 4); the owner runs `tailscale serve`.
2. The E2E account used by earlier labs is also an admin of the real company. Solved: the device lab creates its own
   accounts in a disposable database (section 3).
3. No way to record measurements on a phone. Solved by the panel and its export (sections 5-6).
4. The API origin guard answers 404 to an unknown `Host`, and `tailscale serve` keeps the phone's `Host`. Found and
   solved in this phase (section 4).

Not blockers: the WebKit `/health` message (section 2) and the gameplay list (section 11).

## 2. WebKit `/health` message

**Symptom (F06-AFI):** `bump-f06-socket-stress.mjs` failed once in WebKit with "Fetch API cannot load
http://localhost:4090/health due to access control checks". The rerun passed. It was left open; this phase investigated
it rather than accepting the green rerun.

**Method.** Every step ran against the disposable device lab, never 4010.

1. **Detector lifecycle (`packages/offline/src/online-detector.js`).** The HEAD probe has an `AbortController` with a
   5 s timeout, and its errors are caught. Defect found: `destroy()` (company change, sign-out, unmount) did not abort
   a probe still in flight, so the probe outlived its provider. **Fixed at the root in `922be1cd5`**, with a unit test
   (offline suite 140/140).
2. **Synthetic servers, three engines** (fake web and API with delays, resets, missing CORS, 503, closes):
   - abort, navigation, reload and context close of a probe produced **no** message in any engine;
   - WebKit printed the message only when a response arrived without `Access-Control-Allow-Origin`;
   - Firefox prints it for resets and refused connections;
   - Chromium and WebKit log 503 as "Failed to load resource", which the stress filter hides.
3. **Instrumented stress in the lab.** Every `/health` response (status and CORS header), failure, console and page
   error, and a timeline of the test's own steps:
   - 13 runs in total; WebKit reported the message in 3 (runs 1, 2 and 5), on `/health` and on `/realtime/presence`;
   - every `/health` response recorded in WebKit was 200 with the correct `Access-Control-Allow-Origin`;
   - the failing requests produced no Playwright `response` or `requestfailed` event;
   - in WebKit the report arrives as a **page error**, not as a console message: Playwright converts WebKit's
     JavaScript-sourced console errors into page errors. That is why the console filter never saw it.
   - Chromium's only anomaly: one `/health` probe `ERR_ABORTED`, about 11.8 s after the last cycle, every run. That is
     the probe in flight when the test closes the browser: expected cancellation, no message.
4. **A/B, 12 minutes each, WebKit, two lab accounts in parallel.**
   - A: `routeWebSocket` in pass-through.
   - B: no Playwright route at all.
   - **B reported the message.** Playwright's interception is therefore ruled out as the cause.
   - It came 2 ms after a "Load request cancelled" during the test's `page.goto` from the app to the room link.
5. **Deterministic reproduction: the signed-in app, 30 full navigations in WebKit.**
   - 18 reports, on `/chat/conversations`, `/chat/external/inbox` and `/health` alike;
   - a 12-navigation rerun gave 4 reports and no other page error, hence no unhandled rejection;
   - a bare page doing the same fetch and navigation, in all three engines, gave none.

**Classification: expected cancellation, reported by WebKit as an access-control error (an engine difference),
exposed by the harness.**
- A full document navigation cancels the app's in-flight cross-origin fetches. Every one of them is handled: the
  detector catches its probe, and the other callers catch theirs.
- WebKit reports each cancelled load with the CORS wording. Chromium and Firefox do not report it.
- In the product, the same report would appear in Safari's console when a person reloads during a request. It is
  invisible to users, changes no state, and loses no data.
- It is not specific to `/health` or to Bump.
- The real defect found on the way (`destroy()` not aborting) is fixed.

**Harness fix (no generic hiding).** `bump-f06-socket-stress.mjs` does not ignore it. It counts it apart, only when
all of these hold:
- the message is exactly "Fetch API cannot load … due to access control checks";
- its host is the lab API;
- it arrives while the test's own `page.goto` runs, or within 1.5 s after it.

Any other occurrence, or any other error, still fails the check. The count appears in the run output and in the JSON.

**After the fix:** 3 runs of `bump-f06-socket-stress.mjs` in the device lab passed 14/14. The message did not occur in
those runs, so the attribution was not exercised there. Its pattern was checked against the real message text:
- the split page-error form and the plain console form both match the lab API host;
- a 4010 URL does not match.

**Other observation (not Bump, not fixed):** a member created without a role (lab Jugador 2 and 3) gets 403 every
2 minutes from `/chat/conversations`, `/chat/external/inbox` and `/notifications/summary`, and once from
`/chat/mirai/status`. The shell polls modules the member cannot use. The only effect is "Failed to load resource" noise
in the console. Noted for the owning modules.

## 3. E2E isolation

### Earlier incident (F06-AFI): what it wrote

The F06-AFI report (section 2) stands. To be explicit:
- The incident **did write**. Every sign-in created a Supabase auth session (a row in the auth schema of the shared test
  instance), and the unpinned labs read data in the real company's context.
- What is not proven is the absence of other writes. The 4010 process was not inspected, by instruction.
- It must not be described as "no writes".

### The device lab removes the shared accounts

`scripts/bump-device-lab.mjs start` builds a disposable environment on this PC:

| Part | Where | Notes |
|---|---|---|
| Postgres | container, published on 127.0.0.1:5483 | empty database; full migration history and seed applied |
| Supabase (Auth, REST, Realtime, Storage, Kong) | containers, Kong on 127.0.0.1:5482 | the installer's compose file, own project name `runly-bump-device-lab`, fresh secrets |
| API | `node apps/api/src/index.js` on 5481 | every key of `.env`, `.env.local`, `apps/api/.env*`, `infra/installer/.env*` blanked; LiveKit off; `DOTENV_CONFIG_PATH` empty |
| Web | candidate build served on 127.0.0.1:5480 | `runtime-config.js` derived from the page address |
| Accounts | `jugador1..3@bump-lab.test` | made through the real setup and user-creation API; random passwords in `.e2e/device-lab/` (git-ignored) |
| Company | "Laboratorio Bump" | the only company in the database |

`stop` removes the containers, volumes (database included), the API and web processes and the state files.

### Rules enforced (`scripts/lib/bump-lab.mjs`)

- **Server identity:** `/health` of the lab API carries the lab id and the database fingerprint. The preflight refuses
  any mismatch before a sign-in.
- **Disposable database:** a `device-lab` identity is refused if its database is the one in `.env`.
- **Destinations:** a `device-lab` identity is refused unless its API, web and auxiliary origins are loopback. The
  browser guard blocks any other origin and records it.
- **Company:** the guard pins `X-Runly-Company-Id` to the lab company. Credentials written for another company are
  refused (`labAccounts`).
- **Ambiguous configuration:** `E2E_API` or `E2E_WEB` that differ from the identity, an empty or foreign
  `runtime-config.js`, or a missing field all abort the run.
- **Never 4010 or 5173:** both are refused as lab ports and blocked by the guard.

Self-test (`scripts/bump-lab-selftest.mjs`): 41/41, including 5 new device-lab cases.

### Isolation check (`scripts/bump-device-lab-isolation.mjs`): 21/21

- Preflight passes, and the identity kind is `device-lab`.
- The database holds exactly one company (the lab one) and only `@bump-lab.test` people.
- Each of the three accounts:
  - signs in;
  - is a member of the lab company only;
  - gets Bump (`mode: labs`, `online: true`);
  - gets 403 with the shared E2E company id and with a random company id.
- A lab browser cannot reach 4010 or 5173; exactly those two attempts were recorded.
- The MirAI bot profile (`is_bot`), which the API creates on demand, is not counted as a person.

No real user, membership or permission was created, changed or removed. The 4010/5173 servers were not contacted.

## 4. Physical device lab

Owner instructions: `docs/games/START-PHYSICAL-TESTS.md`. Summary:

| Step | Command or action |
|---|---|
| Start | `node scripts/bump-device-lab.mjs start` (add `--no-build` to reuse the last build) |
| State | `node scripts/bump-device-lab.mjs status` |
| On this PC | `http://localhost:5480` |
| Phones | owner runs `tailscale serve --bg --https=443 http://127.0.0.1:5480`, then the same for 8443 → 5481 and 10000 → 5482 |
| Check on phone | `https://<pc>.<tailnet>.ts.net:8443/health` shows `"lab"` |
| Accounts | `.e2e/device-lab/ACCESO.txt` |
| Stop | Ctrl+C or `node scripts/bump-device-lab.mjs stop`; then `tailscale serve --https=<port> off` for the three ports |

**Why Tailscale and not the LAN IP.** `http://<lan-ip>` is not a secure context. The browser then refuses
`AudioWorklet` (the limiter) and `crypto.randomUUID`, and Runly does not start. `tailscale serve`:
- serves a valid certificate;
- reaches only the owner's tailnet devices;
- needs no firewall change and opens nothing to the internet.

It is a background serve configuration, not a permanent service of the lab. The owner runs and removes it.

**Origins.** The lab's `runtime-config.js` derives the API and Supabase origins from the page address:
- `localhost` gives `http://localhost:5481` and `http://localhost:5482`;
- an HTTPS tailnet name gives `https://<name>:8443` and `https://<name>:10000`.

The API admits the games WebSocket from the web origin and from the tailnet origin read at start
(`GAMES_WS_ALLOWED_ORIGINS`).

**Host guard (found in this phase).** The API serves its administrative routes only for the hosts of `RUNLY_APP_URL`,
`RUNLY_API_URL` and loopback. Any other host gets 404 (website origin guard). `tailscale serve` forwards the phone's
`Host`, so every phone request would have failed. With a tailnet name, the lab now sets `RUNLY_API_URL` to
`https://<name>:8443`. Verified against the running lab:
- `Host: <name>:8443` gives 401 (signed out, as expected);
- any other host gives 404.

**Not verified here:** the phone path through `tailscale serve` itself. Running it is the owner's step, and it was not
run from this session.

**Limits:** the 20-room pilot limit (`RUNLY_GAMES_MAX_ROOMS=20`) applies in the lab. MirAI's web search and local AI are
off.

## 5. Diagnostics panel

`apps/desktop/src/games/bump/diagnostics.js` and `hud/DiagPanel.jsx`.

**When it exists.** Only when `runtimeConfig.RUNLY_LAB_ID` is set and Labs is on. Only lab `runtime-config.js` files
carry a lab id; `RUNLY_LAB_ID` must never be set on a real instance (Founder checklist). Anywhere else there is no
collector, no listener and no button. The panel is closed by default behind an activity button in the top bar.

**Cost.**
- `frame()`, `sim()` and `render()` write into fixed 600-sample rings: a few array writes per frame, plus two
  `performance.now()` calls per frame inside the lab only.
- The panel reads at 2 Hz (every 500 ms), never at 60 Hz.
- Physics, rules and rendering are unchanged. It only reads timings and the stats the audio, sync and connection
  already keep.

| Section | Readings |
|---|---|
| Graphics | current and average FPS; frame p50, p95 and p99; long frames (> 50 ms); worst frame; internal canvas size; DPR; selected and effective quality; performance tier; participants; render p95 (effects included); effects on or off |
| Simulation | fixed 60 Hz; update p95 per step (event dispatch included); steps; drift (simulated / real time); phase; round |
| Multiplayer (online only) | WebSocket state; RTT; snapshots per second; reconnections; prediction corrections and the largest one; average and worst input confirmation; time since the last server snapshot |
| Audio | format; track; AudioContext state; logical and physical voices; music sources; output peak (last 0.5 s); limiter activity share; deepest gain reduction; ducking; master, music and effects levels; decoded buffer memory |

**Recording (20 s).**
- Records the limiter output (digital, before the device's DAC and speaker) and downloads it as WAV.
- Shows and stores: sample peak, true peak (4× oversampled), clipped samples, sounding segments, deepest limiter
  gain, algorithmic latency, and the device's own latency (`baseLatency` + `outputLatency`).
- The analysis runs once at the end and may cost one long frame.
- `scripts/verify-runly-bump-f06afi.mjs` uses the same analysis (`pcmAnalysis.js`).

**Privacy.** The panel shows no ids of people, companies or rooms. The multiplayer section shows only this device's
connection counters.

## 6. JSON export

"Descargar JSON" (or "Copiar"), format `runly-bump-lab-session/1`:

| Field | Content |
|---|---|
| `candidate` | Runly version, candidate SHA (with `+cambios-locales` when the build had uncommitted app changes), lab id |
| `startedAt`, `exportedAt` | ISO dates |
| `device` | browser user agent, platform, mobile flag, viewport, screen, DPR, orientation, cores, memory class, touch, secure context, AudioWorklet support, battery level and charging (only if the browser exposes it) |
| `automatic` | the panel readings at export time: graphics (quality, participants), simulation, network, audio |
| `events` | network state changes and reconnections, audio recordings, page errors (first 50, messages cut to 160 characters) |
| `unavailable` | what could not be measured: device temperature (no browser exposes it), and battery when not exposed |
| `human` | the observations form, or `null` |

- **Excluded:** passwords, cookies, tokens, emails, ids of people, companies or rooms, and company names.
- **Never invented:** temperature is always listed as unavailable. Heat appears only as the tester's own answer.
- **Observations form** (`human`):
  - fluidity (1-5);
  - perceived heat (none, mild, notable, strong);
  - visual quality (1-5);
  - touch controls (1-5 or not applicable);
  - clarity of warnings (1-5);
  - music quality (1-5);
  - audible clicks (no, unsure, yes);
  - identifying one's character (1-5);
  - problems seen (free text, 2000 characters at most).
- Answers live in the tab's `sessionStorage` until the tab closes.

### Panel and export check (`scripts/bump-device-lab-panel.mjs`): 15/15

Device lab, 2026-12-10, candidate build `7b6d88c48`:
- Without a lab id in the runtime config there is no diagnostics button. Runly start requests 0 Bump assets (lazy
  loading kept).
- Solo match with the panel open: 59.5 FPS (Chromium headless); graphics, simulation and audio sections shown; no
  multiplayer section offline.
- 20 s recording: WAV downloaded; on screen and in the report:
  - sample peak 0.75, true peak −2.5 dBTP, 0 clipped samples;
  - deepest limiter gain 0.955 (−0.4 dB);
  - limiter latency 5 ms; device base and output latency 10 + 40 ms (headless Chromium's own values, not a phone's).
- Export:
  - format and candidate present;
  - automatic block measured, and the recording appears in the events;
  - notes in `human` only;
  - temperature listed as unavailable;
  - none of the passwords, emails, the company id, `access_token`, `refresh_token`, `eyJ` or `Bearer ` appears.
- No page errors.
- Phone layout (WebKit, iPhone 13 emulation): the panel fits inside the viewport. Before any match it shows "—", not
  zero (fixed in `02240dc18`).

Screens: `.e2e/shots/runly-bump-f06frc/panel-desktop-match.png`, `panel-phone.png`.

## 7. Android protocol (Chrome)

Record each item as pass, fail or note. Export the JSON after each numbered block.

1. **Device.** Note model, Android version and Chrome version. Battery above 50 %, power saving off, brightness fixed.
   Note battery % yourself.
2. **Reach.** Open the `:8443/health` check, then the lab. Sign in as Jugador 1.
3. **Start.** Open the Runly Bump link from `ACCESO.txt` (MirAI and `/jugar` are off in the lab), then the back
   arrow to the menu. Music starts only after the first tap.
4. **Panel.** Open it: AudioContext `running`, limiter `activo`, format `ogg` (Chrome).
5. **Solo, standard quality, 4 players.** Play one match. Note FPS, p95 and long frames in round 1. Export.
6. **Solo, 8 players** (7 bots, 3 rounds). Note FPS and p95 in rounds 1 and 3. Record 20 s during the fiercest moment.
   Export.
7. **Light quality.** Settings, then light quality. Repeat step 6 for one round. Compare render p95.
8. **Warm-up.** Three matches in a row at 8 players. In the third: FPS, p95, long frames, battery %, heat by touch
   (your answer only). Export.
9. **Interruptions.** Lock the screen, switch apps, receive a notification. Solo stays paused and silent until
   "Seguir".
10. **Multiplayer** (with a second device as Jugador 2). Create a room, invite, play 2 matches. Note RTT, snapshots per
    second, corrections and reconnections. Turn airplane mode on for 5 s on one device: the match continues and the
    music does not restart. Export on both devices.
11. **Orientation and touch.** Section 9.
12. **Close and reopen** three times. Music stops on close, and Runly stays responsive.

## 8. iPhone protocol (real Safari)

As section 7, with these differences:
1. Note model, iOS version and Safari. Safari is the only engine on iOS, so this is the real Safari test.
2. In the panel, the format must be `m4a` (Safari cannot play OGG). The limiter must be `activo`. If it shows
   `fallback`, note it: AudioWorklet is missing, and the hard-clip path is in use.
3. **Ring/silent switch:** with the switch on silent, Web Audio is muted by iOS. Test both positions and note the
   behaviour.
4. **First tap:** music must start on the first tap after opening, never before it.
5. **Audio after an interruption:** lock the screen for 10 s during a solo match. On return, the match is paused. After
   "Seguir", sound must come back. Repeat with a phone call or Siri if possible.
6. **Downloads:** the JSON and WAV go to Files > Downloads. Send them as files, not screenshots.
7. **Safe areas:** the top bar and touch controls stay clear of the notch or Dynamic Island and of the home indicator,
   in both orientations.
8. **Low Power Mode:** one match with it on. Note FPS and p95 (iOS may cap the display at 30 Hz).

## 9. Listening protocol

**Fixed:** the audio files are not modified, re-encoded or rebalanced in this phase. Perceptual approval belongs to
the owner.

**Measure from the recordings (panel, "Grabar 20 s"):**

| Measure | Pass | Source |
|---|---|---|
| Sample peak | ≤ 0.75 (−2.5 dBFS) | WAV of the limiter output |
| True peak | ≤ −1 dBTP | 4× oversampled estimate |
| Clipped samples | 0 | WAV |
| Gain reduction | reported; deep values (below −6 dB) during normal combat are a mix note, not a failure | limiter window, deepest over the recording |
| Event durations | reported; compare with the cue lengths in `audio/sfx` | sounding segments, with the music level at 0 |
| Limiter latency | exactly 5 ms (240 samples at 48 kHz) | algorithmic, fixed |
| Device latency | reported, not judged | `baseLatency` + `outputLatency` from the browser |

**Latency, two different things:**
- the **5 ms algorithmic latency** is the limiter's lookahead, identical on every device;
- **full device latency** is the browser's base latency plus the output path (DAC, Bluetooth, speaker).
- A Bluetooth headset can add 100-300 ms, and that is not a game defect. Record it with the headset model.

**Listening (headphones, then the phone speaker):**
1. Each loop through two full cycles: Jelly World, Jelly Friends and Crystal Rush. Listen for clicks, gaps or jumps at
   the seam.
2. Each crossfade, 5 times: menu ↔ "Jugar con compañeros", and lobby → match → results.
3. Ducking: `warning`, `sudden` and `fallMe` over Crystal Rush. The music dips and recovers without pumping.
4. 8-player combat for one minute: no harshness and no audible limiting. Record 20 s here.
5. Mix: is any cue too loud or too soft against the music? Note the cue and the moment. Do not change anything: the
   note goes to the art team's list.

Report in the observations form (music quality, audible clicks), with the WAV files.

## 10. Graphics and touch: manual cases

Record per device, browser and orientation. Do not certify a device that was not used.

| # | Case | Look for |
|---|---|---|
| 1 | Phone portrait | island framed above the touch controls; HUD legible; no element under the notch or home bar |
| 2 | Phone landscape | stick and buttons at the sides, reachable with thumbs; island centred |
| 3 | Desktop (keyboard) | WASD and arrows, Space, E or Shift, P or Escape |
| 4 | Standard vs light quality | light is visibly simpler but clear; FPS and p95 compared in the panel |
| 5 | Reduced motion (system setting or Settings) | no shimmer, impact burst or celebration; game still readable |
| 6 | 2, 4 and 8 players | identifying your own character at a glance; badges readable at 8 |
| 7 | 3 matches in a row | no slowdown, no stuck audio, memory stable (buffer memory in the panel) |
| 8 | Grouping | 4 or more Bumpies in a pile: readable; no lost character |
| 9 | Rapid direction changes | the stick follows; no drift after release |
| 10 | Brace | visible shield; timing clear |
| 11 | Platform collapse | ring warning visible before the fall; tiles drop as warned |
| 12 | Falls | clear when someone is out, and when you are |
| 13 | Celebrations | round and match end readable; results reachable |
| 14 | Reconnection (online) | "Reconectando, la partida sigue…" then back; no duplicate players |
| 15 | Safe areas | both orientations, notch and home indicator |
| 16 | Buttons | top bar buttons at least 44 px; no accidental close |
| 17 | Camera | follows the action; nobody hidden under the HUD or the controls |
| 18 | HUD | scoreboard and status chip legible at 8 players |

## 11. Sudden death: reproducible scenario

`scripts/bump-sudden-scenario.mjs` runs everything under the real rules:
- the shipped mode (Last Bump Standing), the shipped arena and the shipped bot brain;
- no injected event, and no rule or constant changed;
- every seat driven by a bot brain, the person seat included, through the same `setInput` door a person uses. The seed
  therefore fixes the whole match.

The script searches seeds until sudden death fires, then replays each scenario and compares the round tick and the
state hash.

| Run | Seeds tried | Reached | Replayed identically |
|---|---|---|---|
| 4 players, normal | 41 | 5 (seeds 4, 13, 31, 40, 41) | 5/5 |
| 8 players, normal | 5 | 3 | 3/3 |

Sudden death always begins at round tick 1058 (17.6 s). The arena's collapse schedule is fixed per round: it begins
whenever the collapse reaches the minimum ring with two or more still standing. Most rounds end earlier, which is why
only some seeds reach it.

**Injected-event tests stay separate.** In `verify-runly-bump-f06afi.mjs` (section 4 of F06-AFI), when a real match
does not reach sudden death, the warning and sudden cues are injected into the audio engine. That capture is
labelled `…-injected`. It tests the audio chain, never the rules.

**In the browser:** a solo match with 7 bots at normal level reaches sudden death in some rounds. Look for the
`sudden` cue and the ring warnings. There is no lab hook to choose a seed in the UI, and none was added.

## 12. Gameplay: evaluation list

For the owner's sessions. No balance change and no redesign come from this phase. Each item is a question to answer
with evidence (panel export, recording, notes).

1. **Identification at 8:** can each player find their Bumpy within 2 s after a scramble?
2. **Brace:** is the protection window understood without explanation? Is it used, or ignored?
3. **Bump timing:** does a hit feel caused by the press (input feel at the measured device latency)?
4. **Collapse warnings:** is there enough time to react to the ring warning on a phone?
5. **Round length:** with sudden death at 17.6 s of round time, do rounds feel too short or too long at 2, 4 and 8?
6. **Bots:** is "normal" beatable by a new player? Does any bot behaviour look unfair or stuck?
7. **Touch:** is the stick size right on small phones? Any accidental Brace while steering?
8. **Camera:** does framing ever hide the player near the edge?
9. **Online:** do prediction corrections show as visible jumps at the measured RTT?
10. **Rematch flow:** is "Revancha" and "Listo" clear for the non-host?
11. **Audio cues:** does every important event have a sound you notice over the music?

## 13. VPS preparation (consolidated; nothing executed)

| Area | Item |
|---|---|
| Image | build from a commit containing F06-FRC (candidate SHA in section 15); no image was built or published here |
| Migrations | none new since F06 (`bump-f06-migrations-lab.mjs` 21/21, 2026-12-09); `prisma migrate deploy` at update time |
| Environment | `RUNLY_GAMES_REALTIME=on`; `RUNLY_GAMES_BUMP_ACCESS=preview`; `RUNLY_GAMES_PREVIEW_COMPANIES=<ids>`; `RUNLY_APP_URL` set (its origin is admitted by the games WebSocket; `GAMES_WS_ALLOWED_ORIGINS` only for extra origins); `RUNLY_GAMES_MAX_ROOMS=20`; **`RUNLY_LAB_ID` not set** |
| WebSocket proxy | `sudo node infra/installer/games-proxy.mjs install`; include the snippet in the TLS server block; `nginx -t`; reload; `games-proxy.mjs status` and `probe` (101); `node scripts/diagnose-games-ws.mjs --api https://<host>/api` prints `[ok]` |
| nginx and TLS | WebSocket upgrade headers and timeouts come from the snippet; the existing certificate covers the games WebSocket path (`/games/ws` behind the API prefix); no new host |
| Diagnostics | `/health` (no `lab` field on a real instance); `diagnose-games-ws.mjs`; API logs for `games` lines |
| Limits | 20 rooms per instance, 5 per company, 200 sockets, single process |
| Independent disable | `RUNLY_GAMES_BUMP_ACCESS=off` hides Bump; `RUNLY_GAMES_REALTIME=off` disables multiplayer only (solo stays) |
| Rollback | previous image (no schema change since F06); remove the include, `nginx -t`, reload, `games-proxy.mjs remove` |
| Monitoring | room count and sockets per process; WebSocket 4xx/5xx rate at nginx; API memory after a day of rooms |

Owner's procedure: F06-AFI report section 9, "VPS WebSocket proxy validation". It is unchanged.

## 14. Founder Preview checklist

Founder Preview stays **off**. Every box below needs evidence before the owner decides.

- [ ] Physical Android (section 7), at least one device, exports attached.
- [ ] Physical iPhone with real Safari (section 8), exports attached.
- [ ] Two devices at once, online (sections 7.10 and 8).
- [ ] Listening protocol (section 9) with WAVs, and the owner's perceptual approval.
- [ ] Graphics and touch cases (section 10) on each device used.
- [ ] Gameplay list (section 12) reviewed by the owner.
- [ ] WebKit `/health` item closed or accepted (section 2).
- [ ] VPS proxy validated on the target instance (section 13).
- [ ] Preview companies and admins approved by the owner.
- [ ] Image built from the candidate SHA or later; `RUNLY_LAB_ID` unset in production.
- [ ] Owner's explicit approval to enable `RUNLY_GAMES_BUMP_ACCESS=preview`.

## 15. Candidate and test results

**Candidate SHA:** `75a0a24cac625356f49b76028f52ad1887c60882` (code). This report is in the commit after it, which changes documentation only.

All runs on 2026-12-10, against the device lab unless stated. The lab web build is the candidate as of `7b6d88c48`.
Later app changes are lab-only: the panel's empty readings (`02240dc18`) and script fixes.

| Suite | Result |
|---|---|
| Bump unit tests (`apps/desktop/src/games/bump/__tests__`) | 57/57 |
| Shared sim tests (`apps/shared/games/bump/__tests__`) | 35/35 |
| API games tests | 13/13 |
| Offline package (online detector included) | 140/140 |
| Lint (ESLint on every changed file) | clean |
| Lab self-test `bump-lab-selftest.mjs` | 41/41 |
| Isolation `bump-device-lab-isolation.mjs` | 21/21 |
| Panel and export `bump-device-lab-panel.mjs` | 15/15 |
| F06-AFI certification `verify-runly-bump-f06afi.mjs` (journey, online, preferences, loops, Firefox, WebKit) | 117/117 |
| Socket stress `bump-f06-socket-stress.mjs` | 13 diagnostic runs (3 with the WebKit report, section 2), then 3/3 at 14/14 after the harness fix |
| Sudden-death scenario | 4 players 5/5, 8 players 3/3 replayed identically |
| Asset integrity (`sha256sum -c`) | 93/93 |
| Lazy loading | 0 Bump assets at Runly start (panel check) |

Notes:
- `verify-runly-bump-f06afi.mjs` first gave 116/117 in the device lab. The reopen check counted AudioContexts across a
  full page reload, because the lab has no `/jugar` (MirAI is off). The script now opens Bump through the app router
  when the app is loaded (`ef6d845a9`). The rerun gave 117/117, with 4 opens and 3 closes in one page, as in F06-AFI.
- The isolation check first gave 20/21 after the other suites had run: the MirAI bot profile (`is_bot`), which the API
  creates on demand, was counted as a person. It is no longer counted (`75a0a24ca`).
- Not rerun: F03, F04, F05, capture, transfer and bench. This phase changed no server, protocol or shared-sim code,
  and the client changes are lab-only readings.

## 16. Limitations

- Phones were not tested in this phase: no physical device was available to this session. Sections 7-10 are
  procedures for the owner.
- The `tailscale serve` path was verified only up to the API host guard, using a forged `Host` header on loopback. The
  real serve was not run (owner's step).
- Device temperature is not measurable from a browser. Battery is exposed only by Chromium browsers.
- The recording measures the digital output, not the speaker or what a person hears.
- The panel's simulation timing includes event dispatch (audio and effects) in solo, and prediction in online.
- The sudden-death scenario is headless. In the browser it is reached by chance, with no seed choice in the UI.

## 17. Engine readiness for new modes (assessment only)

No code, no rule decisions. F07 decides.

**What the engine already offers:**
- The sim (`apps/shared/games/bump/sim.js`) is pure and deterministic, with seeded RNG and a fixed 60 Hz tick.
- `create()` options: `crystal`, `autoCollapseTicks`, `respawn` (a respawn path with its own state and event exists).
- Arenas come from data (`arenas.js`).
- Modes are files over the sim (`modes/last-bump-standing.js`) that keep their rules in `st.mode`.
- The server, sync and HUD drive a mode through `createMatch`, `stepMatch`, `standings` and `forfeit`.

**Coupling to resolve first:** the server session (`apps/api/src/games/bump/session.js`) and client sync
(`net/sync.js`) import Last Bump Standing directly. A second mode needs a mode registry, with the mode id in the room
and the protocol. This is a contained change, but it touches the network contract.

| Mode | Fit | Missing |
|---|---|---|
| Survival Together (co-op, waves) | good: `respawn` exists; collapse and crystal can be the hazards | a team or shared result in the mode state; hazard spawner; HUD for a shared goal; standings without a single winner |
| Bump Ball (push a ball into goals) | medium | a non-player body in physics and snapshots (codec change); goals in arena data; team assignment; score HUD; bots that chase a ball |
| Crystal Rescue (carry crystals) | medium | collectible or carriable objects in state and snapshots; pickup/drop rules; arena spawn points; bots that path to objects |

Shared needs: the mode registry above, the snapshot codec carrying mode-specific fields, art for new objects, and
per-mode bot behaviour. None of this was started.

## 18. Commits

All local on `main`, not pushed. `213eda9f8`, between them, belongs to the concurrent Edge session.

| Commit | Content |
|---|---|
| `922be1cd5` | online detector aborts its in-flight probe on `destroy()` (root fix, with a test) |
| `3b24787f7` | lab diagnostics panel, collector, limiter lab window, JSON export |
| `f624ca141` | device lab, identity rules for it, isolation check, `/health` response logging |
| `5d0736079` | reproducible sudden-death scenario under the real rules |
| `8240bc62d` | device lab API URL for the tailnet `Host` (origin guard) |
| `407b213cc` | 20 s output recording in the panel; shared PCM analysis |
| `a59abae87` | panel check; socket-stress timeline |
| `7b6d88c48` | socket-stress attributes only navigation-cancelled WebKit reports; F06-AFI verification uses lab accounts |
| `02240dc18` | panel shows "—" before any frame; room link as the way in |
| `ef6d845a9` | F06-AFI verification opens Bump without a reload; owner guide |
| `75a0a24ca` | isolation check ignores the MirAI bot profile |
| (next) | this report |
