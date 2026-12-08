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

## QA

- Unit: `node --test "apps/desktop/src/games/**/*.test.js"` - 20/20 (shared, engine incl. 120-seed bot, suit).
- Browser: `scripts/verify-mirai-orbit.mjs` against API 4090 + preview build - 23/23: Home makes no game request,
  catalog, art without audio, viewports 320/390/768/1280, tutorial, autoplay, pause/resume/background, defeat and record,
  wardrobe, restart, performance, exit, close leak check, Saltos through the catalog, mobile (touch, reduced motion,
  a missing planet image), no console errors. Screenshots in `.e2e/shots/mirai-orbit/` (git-ignored).
- The four existing Saltos scripts now open Saltos through the catalog. `verify-mirai-game-u6.mjs` gave 8/11 on a
  machine at ~79% CPU: the three failures are timing thresholds (Saltos ran at 12.6 fps vs its 49-56 baseline under that
  load); the Saltos source is unchanged since before this work. Re-run on an idle machine before release.

## Limitations and pending

- Not tested on physical iOS/Android devices; Ogg Vorbis playback on Safari not verified.
- Performance numbers come from headless software GL; real GPUs need a check.
- A second Back gesture after pausing navigates the app beneath (the first pauses).
- V2 hats/glasses are not shown in Orbit; chest pins are hidden in the side flight pose.
- The package's portal power-up and animation atlases are unused; portrait backgrounds are composed from panoramas,
  not native portrait art.
- No leaderboard or server-side score validation (by design).

## Release checklist

- [ ] Saltos U6 regression re-run on an idle machine (11/11).
- [ ] Phone QA: iPhone Safari (audio, safe areas, Back), Android Chrome (touch, Back), one low-end device for tiers.
- [ ] `pnpm build:web` clean; Home eager size unchanged.
- [ ] Owner authorizes push and image publication; deploy per the usual flow.
