# Runly Bump F02: core engine, physics, renderer and integrated lab

Date: 2026-12-08. Status: **F02 closed as a technical vertical slice** (local, unpushed, not published, not deployed).
Spec: `docs/superpowers/specs/2026-12-08-runly-bump-f02-core-engine-design.md`. Plan:
`docs/superpowers/plans/2026-12-08-runly-bump-f02-core-engine.md`. Founder Edition is **not** finished: no competitive
rules, no network, no physical-device certification.

## 1. Commits (separable, in order)

| Commit | Subphase | Content |
|---|---|---|
| `2cd04432a` | F02-A | Spec + plan, P4/P6/P7/P8 recovered with recommendation and consequences |
| `0ce83d95b` | F02-B | `apps/shared/games/bump/`: constants, input, arena, arenas, physics, sim, snapshot, bots + 14 tests |
| `5e4497cf6` | F02-C | 27 E09 runtime files (hash-pinned), catalogs, lazy assets, Canvas 2D renderer, shared image cache |
| `04b86be6e` | F02-D | Lab shell, touch/keyboard controls, panel/inspector, catalog entry (hidden), host `lazy()` line |
| (this commit) | F02-E | Browser verification script, this report, hash test CRLF tolerance |

Rollback: revert these commits. Outside new folders only `games/catalog.js` (one entry + `visibleGames`),
`GamesCatalog.jsx` (uses `visibleGames`, no record line for labs) and one `lazy()` line in `MiraiGameHost.jsx` changed.

## 2. What exists

- **Simulation** (pure, no DOM/clock/network, `+ - * / sqrt` only): fixed 60 Hz tick; input frames `{seq, mx, my,
  buttons}` quantized to ±127, stale `seq` rejected; acceleration/friction/knockback decay; Bump (charge → dash →
  cooldown), Brace (reduced knockback, blocks and stuns the dasher), head-on clash; circle collisions with relaxation;
  crystal obstacle; flat-top axial arena from `(q, r)` only, centre-sample support with the shared-edge rule; tile states
  stable → warning → breaking → gone; ring collapse stopping at ring 1; **P9**: crystal retires over exactly the last
  collapse and is gone on the tick ring 2 is gone, which starts sudden death (knockback x1.25 every 5 s, cap x2.5);
  falling → out → optional respawn; events; snapshot/restore contract (20 Hz plan); state hash; lab test bots (own RNG).
- **Renderer**: contract projection, cached sky and tile layers, falling actors behind terrain, depth sort,
  interpolation, procedural keyframes (off with reduced motion), semantic effect anchors (RC1 pivots ignored),
  universal Brace ring + front arc (P5), identity per slot = colour + shape + number badge (+ name when ≤ 4 or for you).
- **Lab** (`/jugar` → "Runly Bump · Laboratorio" when labs are enabled): any of the five Bumpies, 1-8 participants
  (varied or all the same character), test behaviour still/wander/bump, crystal, auto collapse, respawn, collapse ring,
  restore, reset, pause, single tick, quality auto/standard/light, frame cap free/30/20, touch controls switch,
  inspector (collisions, pivots, velocities/impulses, tiles with tap-to-collapse), live measurements.

## 3. Findings closed

| # | Resolution | Evidence |
|---|---|---|
| L1 | Time advances only by ticks through `createFixedStep(1/60)`; frames up to 250 ms are absorbed | sim/real ratio 0.993-1.013 on all 7 profiles, including the 20 fps cap and WebKit at 26 fps |
| L2 | Joystick 148 px zone, Bump 80 px, Brace 64 px, HUD 44 px, switches in touch size | "every visible control >= 44x44 and named" passes on 7 profiles |
| L3 | Full-viewport stage; camera fit from the canvas size; panel as side column ≥ 900 px or a sheet | stage inside viewport, no overflow, on portrait and landscape phones |
| L4 | P9 in the engine (not a lab patch) | unit test: 7 tiles left, crystal gone and sudden death on the same tick, body holds on the centre tile; browser: tiles 7 / crystal gone / sudden 1 on 7 profiles |
| L5 | Colour + shape + number per slot | 8 copies of one Bumpy distinguishable (screenshots); unit test of 8 distinct colours and shapes |
| New | A key or button tap shorter than one tick (16 ms) was lost | keys and touch buttons leave a one-tick pulse; unit test |
| New | WebKit software raster recomposited the whole Home under the game: 9.6 fps on the iPhone profile with a 2 ms loop | app root hidden while the game is open: 26.6 fps phone, 29 → 64 fps desktop WebKit, same loop cost |

## 4. Tests

- `node --test apps/shared/games/bump/__tests__/sim.test.js` — 14 pass: contract geometry, shared-edge support,
  collapse order/refusal/stop + P9 + sudden death, input normalization, movement and friction equal for all five,
  Bump/Brace/clash, cooldowns, fall/out/respawn, 8 stacked bodies, worst-case tunnelling, simultaneous elimination,
  determinism + snapshot/restore mid-run, swapped characters give the same outcome, no DOM/clock/random/engine-dependent
  math in the sim.
- `node --test apps/desktop/src/games/bump/__tests__/bump.test.js` — 8 pass: asset hashes vs E09 and no extra files,
  catalog vs manifests (8 directions, 14 clips, anchored effects), arena frames used exist and none is square, direction
  sectors and clip selection, camera fit in 4 viewports, identity, controls (dead zone, diagonals, pulses), lab hidden
  without the flag.
- Regression units: `games/shared` and Orbit engine tests pass (40 total with the above). ESLint clean on all touched
  files. `pnpm build:web` passes.
- Browser: `node scripts/verify-runly-bump-lab.mjs` on a private API 4090 + production preview 5290 — see section 5.

## 5. Browser verification (Playwright 1.63, this machine)

Final run: **139/139 checks pass**. All runs are **emulation**: Chromium/Firefox/WebKit engines, phone viewports and touch emulated, software raster.
**No physical device was tested.** 7 profiles: Chromium, Firefox, WebKit desktop 1280x800; Chromium Pixel 7 portrait
and landscape; WebKit iPhone 13 portrait and landscape.

Checked per profile: Home makes no Bump request (Chromium); only the chosen quality and the characters on the field
load (7 files: 5 atlases + arena + sky; 8 identical Bumpies load one character atlas); stage in viewport; controls ≥ 44
px and named; sim/real ratio at display rate and at a 20 fps cap (desktop); keyboard move, Space, E; blur pauses, pause
freezes, P resumes; touch: Bump button, joystick, release, swipe does not scroll the page (Chromium); 8 participants;
collapse → 7 tiles, crystal retiring then gone, sudden death; close leaves 0 rAF per second; zero page/console errors;
Orbit and Saltos open from the same catalog.

| Profile | sim/real | at 20 fps cap | fps (rAF) | frame p95 | loop cost p95 | decoded art | tier |
|---|---|---|---|---|---|---|---|
| Chromium desktop | 0.995 | 0.997 | 60 | 16.7 ms | 0.9 ms | 28.9 MB | ultra |
| Firefox desktop | 0.996 | 0.993 | 144 | 7 ms | 3 ms | 28.9 MB | ultra |
| WebKit desktop | 1.002 | 1.013 | 64 | 17 ms | 2 ms | 28.9 MB | ultra |
| Chromium phone portrait | 1.000 | - | 60 | 16.8 ms | 0.6 ms | 8.2 MB | ultra |
| Chromium phone landscape | 0.994 | - | 60 | 16.8 ms | 0.6 ms | 8.2 MB | ultra |
| WebKit phone portrait | 0.995 | - | 25.8 | 47 ms | 1 ms | 8.2 MB | balanced |
| WebKit phone landscape | 1.000 | - | 26.2 | 46 ms | 1 ms | 8.2 MB | balanced |

JS heap (Chromium only): 30-34 MB for the whole app with the lab open. Bundle: `BumpLab` chunk 47 KB (16.7 KB gzip),
CSS 2.4 KB, one 3.5-15 KB chunk per manifest; art 1.5 MB download at light quality, 4.5 MB at standard.
Decoded art equals the F01 §11.5 estimate (8.2 / 28.9 MiB), measured from the loaded images.

## 6. Limits and open items

- **Not certified on devices.** WebKit on Windows is software raster; the real iPhone/Android numbers are unknown.
  Target 60 fps on a phone is not demonstrated (26 fps under software raster; the loop itself costs 2 ms).
- Portrait phones show the whole arena at ~31 px per world unit (Bumpies ~39 CSS px): framed, but small. A follow
  camera/zoom is an F03 decision.
- App toasts (Sonner) render above any game dialog and can cover the top-right game buttons (seen in Firefox/WebKit
  desktop). App-wide, also affects Orbit; out of F02 scope.
- Firefox: the app's Supabase auth client throws an uncaught `Navigator LockManager lock` rejection at startup.
  App-wide, unrelated to Bump; filtered in the script and reported here.
- Physics values are first candidates (`constants.js`); test bots are not the F04 bots; mist/ambient particles are not
  drawn; the trail effect is placed behind the body without rotation (RC1 art orientation unknown).
- Hiding the app root while a game is open is done in Bump only; Orbit and Saltos would benefit (closed release, not
  touched).

## 7. Exit criteria

| Criterion | State |
|---|---|
| Pure sim, fixed step, normalized inputs, server-compatible snapshots | Met (tests) |
| Collisions, friction, acceleration, Bump, Brace, cooldowns, fall, elimination tested | Met (tests) |
| Sim speed independent of render rate (L1) | Met (tests + 7 browser profiles) |
| L4 in the engine (P9) | Met |
| Runtime-only E09 assets, hash-verified, lazy, released on close | Met (tests + browser) |
| Renderer: projection, depth, procedural animation, interpolation, anchors, layers, Brace indicator, 8 identities, two qualities | Met (visual review of screenshots, not pixel tests) |
| Controls ≥ 44 px, framing portrait/landscape, focus/pause/input clearing, no page scroll (L2, L3, L5) | Met in emulation |
| Chromium, Firefox, WebKit, desktop and phone profiles | Met in emulation |
| 60 FPS with adaptive degradation | Desktop emulation yes; phones **not demonstrated** (software raster), tiers degrade as designed |
| Saltos, Orbit, Home, MirAI regression | Orbit/Saltos open; Home loads no Bump file; MirAI not exercised beyond the `/jugar` path |
| Physical devices | **Not done** |
