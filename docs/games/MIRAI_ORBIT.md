# MirAI Orbit

Second official Runly game (Cosmic Liquid art direction), opened from the Runly Games catalog (`/jugar`, five taps on
MirAI). Design and plan: `docs/superpowers/specs/2026-12-07-runly-games-mirai-orbit-design.md`,
`docs/superpowers/plans/2026-12-07-runly-games-mirai-orbit.md`. How to add another game: `docs/games/RUNLY_GAMES.md`.

## Code map (`apps/desktop/src/games/orbit/`)

| File | Role |
| --- | --- |
| `engine.js` | Pure rules: orbits, tangential launch, bounded assist, perfect windows, seeded generation with look-ahead viability (`hopViable`), difficulty curve, energy, stars/crystals, combos, hazards (asteroid, comet, black hole), power-ups (shield, magnet, warp), regions, practice tutorial. |
| `render.js` | Canvas 2D view: camera, liquid ribbons, glow sprites, exit window arcs, trail, particles, quality tiers. |
| `character.js` | MirAI rig (front poses) and the flight sprite. |
| `suit.js` | Suits, accessories, V2 color carry-over, flight recolor. |
| `assets.js`, `audio.js` | Hashed asset URLs (`?no-inline`), image cache; Web Audio effects and ambience. |
| `OrbitGame.jsx`, `OrbitWardrobe.jsx`, `orbit.css` | Screens: loading, menu, wardrobe, tutorial, HUD, pause, defeat/record. |

Art lives in `apps/desktop/src/assets/games/orbit/` (777 KB curated from the 2.1 MB package runtime by
`scripts/games/curate-orbit-assets.mjs`, which checks the package checksums; provenance in `SOURCE.md` there).

## Decision log

1. **Rewrite the prototype engine** instead of shipping it: it looked one planet ahead and the assist snapped every
   launch inside the window, so the game played itself. The new engine guarantees a route (2 of the next 4 perfect exits
   capture) and narrows window, assist and capture with difficulty. Bot over 120 seeds x 34 planets never loses;
   imprecision of 0.3 rad drops the average from ~57 to ~31 planets.
2. **Do not reuse the HTML prototype or the atlases.** The atlases are pose transforms of the rig; the runtime draws the
   rig with the same transforms. The self-contained HTML is not used as a bundle.
3. **MirAI V2 compatibility is color only.** The V2 avatar is an SVG orb; Orbit's MirAI is a different drawing. The V2
   color picks the nearest suit until the person chooses one in Orbit. Hats and glasses are not mapped (their anchors
   belong to the orb). Not claimed as full V2 compatibility.
4. **Green fringes** in two backgrounds were removed (despill) during curation; the flight flame is recolored over its
   full hue range so it does not band.
5. **Full-viewport Radix content**, not the app `DialogContent` (that one is a swipe-to-close sheet on phones). Escape
   and the Back gesture pause during play; outside play they close.
6. **No backdrop-filter** in the HUD (Saltos measurement), glass is faked with gradients.
7. **Records are local** (`gameStore`, per company and person) and never trusted for rankings; no endpoint was added.
8. **Lazy everything**: catalog chunk, game chunk, art through `?no-inline` (it was 145 KB with inlined base64, now
   57 KB), audio only after sound is enabled.
9. **Quality tiers** measure frames after a 60-frame warm-up, ignore gaps of 100 ms or more, start fresh each run.

## Measurements (production build, `vite preview`, headless Chromium on a loaded Windows machine)

| Item | Before | After |
| --- | --- | --- |
| Home eager JS/CSS | 16 files, 795.1 KB raw / 219.9 KB gzip | identical |
| `AuthenticatedShell` chunk | 128,295 B | 128,995 B (+700 B: catalog/host routing) |
| Catalog chunk | - | 2.4 KB (1.2 KB gzip) + 20 KB cover, on catalog open |
| Orbit chunk | - | 57.4 KB (19.3 KB gzip) + 3.5 KB CSS, on game open |
| Requests at Home startup for games | 0 | 0 (checked) |
| First Orbit open | - | about 52 files, no audio |
| Frame time, 1x CPU | - | 60 fps, p95 16.7-16.8 ms; JS cost p95 0.7-1.7 ms |
| Frame time, 4x CPU throttle | - | 7.6-20 fps; JS cost p95 4.7-8.6 ms (raster bound, software GL) |
| Heap over 4 open/close cycles | - | 25.9 -> 26.5 MB; 0 rAF after close |

## QA (G7)

- Unit 20/20; `scripts/verify-mirai-orbit.mjs` 23/23. The Saltos U6 script gave 8/11 under load (see G8: the failures
  were software compositing, not Saltos).

## G8: game feel, Cosmic Liquid and release polish (2026-12-07)

### Visual audit against `concept/approved-direction.png`

| Finding | Fix |
| --- | --- |
| Scale: planets covered ~25-29 % of a phone's width and MirAI ~9 % (concept: ~45 % and ~20 %); the screen read empty, like a prototype. | Render-only camera: zooms (1-1.4) until the current and target orbits fill the width under the HUD and follows them sideways. Rules, hits and input (tap anywhere) are world units, untouched. |
| Liquid identity weak: ribbons capped at 420 device px (210 CSS px at DPR 2) and sampled from the dark middle of the panorama. | Bands sized against the screen (40 % of the height, at most 2.6x the source), sampled from the liquid-rich ends, brighter. |
| Perfect launch / pickup sparks turned muddy brown (a fading gold shape over blue). | All light effects and particles are additive (`lighter`); particles under MirAI, smaller (they covered its face). |
| Desktop stars blocky after the first optimization pass. | Whole-number star scaling only at DPR >= 1.5 (2x2 = one CSS pixel); 1:1 below. |
| Wardrobe showed two close buttons (game + wardrobe). | Game close hidden while the wardrobe is open. |
| Comets were the main death for skilled play (bot study) with no warning before entering the view. | Pulsing marker at the visible edge during the last second before a comet enters (including while it waits off screen). Black-hole well ring more visible. |

Kept on purpose: the defeat and record cards (celebrate sprite, cause text, stats) read well once their animation ends;
MirAI's dark visor at some capture angles is the character art.

### Game feel

- Launch: the body stretches along the push (10 %/8 %, 0.2 s) and the jet puffs; a perfect exit adds a gold spark.
- Landing: squash, a small overshoot the other way and settle (damped, same few percent; off with reduced motion).
- Perfect capture: a 3 % camera punch. Planets float (1.6 px) instead of scale-breathing.
- Assist: unchanged. Bot study (40 seeds per level): +/-0.03 rad 55.8 planets (median 75 s), +/-0.2 52.3 (67 s),
  +/-0.3 30.8 (38 s), +/-0.4 10.3 (13 s); skilled runs end on hazards, not on a drain ceiling.

### Progression decisions

- Portal power-up: not added. It would skip the core skill (the timed launch) and needs new rules and tests; shield,
  magnet and slow time already cover defence, reward and time.
- Animation sheets: not used. They are pose transforms of the same rig the runtime animates, at +764 KB.

### Performance (profiled, not guessed)

Chromium trace at 4x CPU, phone DPR 2: 4.8 s of every 5 s in `LayerTreeHost::DoUpdateLayers` (software raster of the
canvas), 151 ms in our JS. Per-layer removal at DPR 1, 4x CPU (12.8 fps = ~78 ms/frame): stars ~40 ms, base gradient
~21 ms, vignette ~21 ms, glows ~20 ms, ribbons ~14 ms. Every costly layer was a scaled drawImage.

Defect found: `frameStats` ignored every interval of 100 ms or more as a stall, so a 5 fps device never degraded (stuck
on the top tier). Now stalls are >= 1 s, warm-up is time based (1 s) and a decision comes after 90 frames or 2.5 s.

Changes: base gradient as one pre-scaled mirrored strip (current + previous region), stars as unscaled or whole-number
copies, glows and planets from a pre-scaled sprite LRU (3 MP budget, released on close), vignette as a static CSS layer.
Tiers: ultra (DPR 2, all effects), high (1.5), balanced (1, one ribbon band, fewer particles), low (0.75, no ribbons or
particles, one star layer). Only decoration and resolution change; never the rules. Hysteresis: one-way per run.

| 4x CPU throttle | Before | After |
| --- | --- | --- |
| Phone DPR 2, top tier | 5.5 fps (stuck there) | 7.8 fps, then settles on low: 26.7 fps |
| Phone DPR 1, top tier | 10.8 fps | 18.9 fps |
| Desktop 1280x800, top tier | 5.4 fps | 10.5 fps |
| `verify-mirai-orbit` 4x measurement (software GL) | 7.6-20 fps | 38-54 fps over four runs (settled tier low; machine under other load) |
| Same with hardware GPU (`E2E_GPU=1`) | - | 60 fps on ultra, JS cost p95 0.8 ms |

Sizes: Home eager unchanged (16 files, 795.1 KB / 219.9 KB gzip). Orbit chunk 57.4 -> 61.1 KB (20.7 KB gzip); catalog
2.4 -> 3.3 KB plus Saltos's 2.3 KB `miraiGame` module (shared with Saltos) for its record. Heap over
4 cycles 26.8 -> 27.3 MB, no rAF after close.

### Runly Games catalog

Each card now shows the person's record ("Tu récord: N", or "Sin récord todavía"), read from each game's own storage
(Orbit: company + person; Saltos: person, its existing key). The description said records were kept per company and
person, which was not true for Saltos: now "Tus récords se guardan solo en este dispositivo".

### Mobile

- Back: root cause was in `@runly/ui` `overlayHistory`: when one overlay closes and another opens in the same commit
  (catalog -> game) the closing one's `history.back()` is still in flight and its target is fixed at call time, so it
  skipped over the new entry; the game had no entry and Back left the page. New entries now wait for that back to land
  (unit test fails on the old code). `BackDismissRoot` gained `rearm` so a game that pauses on Back keeps catching it:
  play -> Back pauses; Back again stays paused; leaving takes a button. Back in the wardrobe closes the wardrobe.
- Window blur pauses (iOS notification center, alt-tab); the AudioContext also resumes from iOS `interrupted`.
- Audio: MP3 fallback from the WAV masters (`scripts/games/encode-orbit-audio.mjs`, 490 KB, mono) fetched only where
  `canPlayType('audio/ogg; codecs="vorbis"')` is empty; all 18 decode with Web Audio; loop points set when a decoder
  keeps the encoder delay. Chromium picks Ogg (checked). Playwright WebKit on Windows has no Web Audio, so MP3 playback on
  Safari is unverified.
- `scripts/verify-mirai-orbit-mobile.mjs` (iPhone 13 / WebKit and Pixel 7 / Chromium emulation): catalog, tap start,
  format selection, touch launches, no scroll/zoom, Back twice, resume, blur pause, landscape, exit, console errors.

### Results (final build, sequential runs)

- Unit: games 21/21, `overlayHistory` 2/2.
- `verify-mirai-orbit.mjs`: 25/25 (catalog record checks added; the Saltos block is now a routing smoke, gameplay is U6's).
- `verify-mirai-orbit-mobile.mjs`: 12/12 Chromium, 12/12 WebKit.
- `verify-mirai-game-u6.mjs` (Saltos): with GPU 12/12 at 60 fps. Software compositing: 9/11 on this build and 8/11 on the
  pre-G8 build in the same conditions (blurred dialog composites at 12-14 fps there): environment, not a regression.
- `verify-home-a11y-u6.mjs`: 19/19 with axe-core (`AXE_PATH`).
- `verify-mirai-sounds-u6.mjs` and `verify-mirai-v2.mjs`: blocked at wardrobe `radio` selectors; fixed in G9 (below).
- Screenshots: `.e2e/shots/mirai-orbit-final/` (git-ignored).

## G9: final release gate (2026-12-08)

No new game scope. Closed the open regressions, reviewed the shared change, prepared the device pass.

- **Wardrobe selectors.** The wardrobe's section control (`SegmentedControl` `auto`) needs 345 px for its five labels and
  gets a 330-340 px column at every width, so it renders its accessible dropdown form ("Qué cambiar: <section>" button,
  `menuitemradio` items). That is the component working as designed, not a defect. The checks now choose a section
  through the real roles (`radio` when the row fits, otherwise the menu), and compare build assets by name without the
  hash (`greeting-<hash>.wav`) and recognize `?raw` SVG chunks by content, which also makes "nothing fetched on load"
  meaningful against a production build. Accessories, color, expressions, sounds and Saltos all pass (v2 27/27).
- **`overlayHistory`.** Consumers: `Dialog` and `Sheet` (both are `BackDismissRoot`, so every modal, sheet, side panel and
  viewer) and `OrbitGame`, the only user of `rearm`. Without `rearm` the effect dependencies are `[open, undefined]`, as
  before. Four tests added (nested overlays, close by Escape, re-registration after a handled Back, close after a
  navigation on top); they pass on the pre-G8 code too, so the G8 change kept those behaviours. 6/6.
- **Playwright WebKit (Windows) lab.** After login the page hangs when the notifications service worker registers (same
  in the published build, see `docs/RUNLY_HOME_CONVERSATIONAL_EXPERIENCE.md` CX17); the sounds check blocks service
  workers in WebKit. That WebKit build has no Web Audio (`AudioContext` undefined), so its 5 audio-graph checks fail by
  construction and one more fails on WebKit's `interactive-widget` viewport warning; the non-audio checks pass. Audio on
  Safari is covered by the device pass.
- **Phone access.** Plain HTTP on a LAN address is not a secure context: `crypto.randomUUID` is missing and the app stops
  at login (verified). Private routes: `adb reverse` (Android) and `tailscale serve` HTTPS (iPhone, needs approval).
  Guide: `PHYSICAL_TEST_GUIDE.md`.
- **Visual review.** Screenshots from G8 reused (game code unchanged since `6ab1ec396`): contact sheet
  `.e2e/shots/mirai-orbit-final/contact-sheet.jpg` (129 KB, 12 screens: catalog, menu desktop/mobile, wardrobe, tutorial,
  play desktop/tablet, flight, advanced region, pause, defeat with record, Saltos). No layout defect found.

Results (production build via `build:web` at `7b9978d49`, private API, sequential):

| Check | Result |
|---|---|
| Unit (games + `overlayHistory`) | 27/27 |
| Home eager JS/CSS | 16 files, 795.1 KB / 220.0 KB gzip; no game chunk |
| `verify-mirai-orbit` software / GPU | 25/25 / 25/25 |
| `verify-mirai-orbit-mobile` Chromium / WebKit | 12/12 / 12/12 |
| `verify-mirai-game-u6` (Saltos, GPU) | 12/12 |
| `verify-home-a11y-u6` (axe-core) | 19/19 |
| `verify-mirai-v2` | 27/27 |
| `verify-mirai-sounds-u6` Chromium / WebKit | 12/12 / 6/12 (no Web Audio in that WebKit, see above) |

## Limitations and pending

- No physical iPhone/Android test yet (guide ready). MP3 on Safari and Ogg on recent Safari are unverified; the
  Windows WebKit lab has no Web Audio, so audio on WebKit is untested.
- Phone access needs a secure origin: `adb reverse` or `tailscale serve` (owner approval); plain LAN HTTP does not work.
- In Playwright WebKit (Windows) one spark drew dark; additive drawing should make that impossible, check on a real iPhone.
- The low tier (DPR 0.75) looks soft on DPR 3 screens; it only engages after three slower tiers failed.
- V2 hats/glasses are not shown in Orbit; chest pins are hidden in the side flight pose (decision, see suit.js).
- Portal power-up and animation sheets unused (decision above); portrait backgrounds are composed from panoramas.
- No leaderboard or server-side score validation (by design).

## Release checklist

- [x] Saltos U6 regression with hardware GPU 12/12. Verified: 2026-12-07 (E2E_GPU=1, private API + preview build).
- [x] Home eager size unchanged after `build:web`. Verified: 2026-12-07 (16 files, 795.1 KB / 219.9 KB gzip).
- [x] Back gesture never exits a run in emulation. Verified: 2026-12-07 (verify-mirai-orbit-mobile, both engines).
- [x] Wardrobe and sounds regressions closed. Verified: 2026-12-08 (v2 27/27, sounds Chromium 12/12, production build).
- [x] `overlayHistory` consumers reviewed, `rearm` optional. Verified: 2026-12-08 (6/6 unit, 4 new pass on pre-G8 code too).
- [ ] Phone QA on devices (`PHYSICAL_TEST_GUIDE.md`): iPhone Safari (audio format, safe areas, Back), Android Chrome (touch, Back), one low-end device.
- [ ] Owner decides on publishing Games with `main` (see CX17/INT2 in the Home record) and authorizes images; deploy per the usual flow.
