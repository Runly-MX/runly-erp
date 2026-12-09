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
| 60 FPS with adaptive degradation | Desktop emulation yes; tiers degrade as designed. Phone budget (F01 §6: p95 ≤ 22 ms on a mid-range phone) **moved to F03 exit** (roadmap: "budgets of section 6 measured; physical phone check") |
| Saltos, Orbit, Home, MirAI regression | Met 2026-12-08 (section 9): Orbit 25/25 + mobile 12/12, Saltos (MirAI Play U6) 12/12, games unit tests 21/21; Home loads no Bump file |
| Physical devices | **Not done**; an F03 exit criterion by the F01 roadmap, not an F02 blocker |

## 8. Art Pack RC2 integration (2026-12-08)

Source: `runly-bump-founder-runtime-e09-art-rc2.zip` (sha256 `bc77b10c…cd83`), CRC clean and every entry of its
`checksums.sha256` verified. The sources ZIP `runly-bump-berry-art-rc2-sources.zip` (sha256 `206ef9dc…234a`) is the
art backup only; nothing from it enters the repo.

**Actual changes vs E09 RC1** (diff of both extracted packages): only the Berry and Mint atlases and manifests (128 and
256) change among runtime files, plus the new `art-render-policy.json`. Grape, Sunny, Splash, the arena and the sky
are byte-identical. In the manifests, region IDs, `sourceSize`, pivots, the 8 directions and all 14 clips (keyframes
and durations) are identical (the only textual change is `-0.0` written as `0.0`). Rect/trim change for
`berry_direction_front_left` and `berry_pose_dizzy_stars` only (9 Berry rects move in the repack); Mint keeps every
rect. Physics contracts are not runtime files and the sim does not read art.

**Imported:** the 8 Berry/Mint files and `art-render-policy.json`; `SOURCE.sha256` re-pinned (the test still requires
runtime files only and byte equality). The repo does not use `character-catalog.json` or the embedded lab data, so
they were not imported. Cache invalidation is by content: Vite emits new hashed URLs (`berry-256-D_qnCaiz.webp`,
etc.), and the in-memory image/manifest caches live per lab session. Crop rectangles always come from the manifests
by name; nothing was hand-coded.

**D6 policy in the F02 renderer:** `SUPPRESS_SEPARATE_EFFECT` + `clipEffect()` in `catalog.js`, used by `drawActor`.
A test pins the constant to `art-render-policy.json` and checks the victory effect of all five characters at both
qualities (Grape/Sunny: none; Splash/Berry/Mint: their own effect; other clips untouched). The F02 sim has no
victory state yet, so in game the policy first shows with F03; it is visible today in the Founder Family Lab.

**Verification**
- `node --test apps/desktop/src/games/bump/__tests__/bump.test.js` 9/9; sim tests 14/14.
- `scripts/verify-runly-bump-lab.mjs` on a private API 4090 + preview 5290 built with RC2: **139/139** (7 profiles,
  Chromium/Firefox/WebKit, desktop and phone emulation).
- Founder Family Lab and Arena Lab from the RC2 package, Playwright in Chromium, Firefox and WebKit, 128 and 256:
  Berry idle `front_left` vs `front_right`, Berry `stunned`, Berry/Mint `defeat`, victory of all five; zero page
  errors; Arena Lab loads with 5 characters in all three engines. Emulation only, not physical devices.

**Visual review (not an artistic approval)**

| Item | Result |
|---|---|
| D4 Berry `front_left` | Mirror removed and wink on the correct eye, **but identity drifts**: more magenta/saturated than the other 15 Berry regions, smooth glossy body instead of drupelet texture, much smaller crown, longer separate limbs, nearly frontal angle. Walking from `front_right` to `front_left` visibly swaps the character's look. **Defect reported; not certified.** |
| D7 Berry `stunned` | Consistent with D4 (same sheet) and no longer matte, but same identity drift; reads as frontal/standing rather than dizzy-tilted. **Not certified.** |
| D5 Berry/Mint `defeat` | Blue puddle replaced by own-colour puddle; shape and alpha unchanged. Looks correct. |
| D6 victory | Grape/Sunny no longer double. The note that Berry also doubles was **wrong** (corrected in section 9 with the region crops): the pink ground splash seen in the lab is Berry's separate effect, not part of the pose. Grape and Sunny cheer poses float above the shadow (F01 D6 note): art/pose intent, not a renderer offset. |

**Rollback to RC1 (verifiable):** the RC1 files are in commit `5e4497cf6`
(`git checkout 5e4497cf6 -- apps/desktop/src/assets/games/bump/characters/berry`), whose `SOURCE.sha256` pins them
(`berry-256.webp` `69e97578…76cc`). Berry is one atlas, so the RC2 D5 fix cannot be kept alone without new art: the
choices are full RC2 Berry or full RC1 Berry. Mint RC2 (D5 only) is independent and can stay either way. After a
rollback, put the four RC1 hashes back in `SOURCE.sha256`.

**D1-D3:** already resolved in the renderer (F02-C): semantic anchors and layers per effect kind (`EFFECT_ANCHORS`)
and the universal Brace indicator drawn under every character; nothing is inferred from the feet pivots. RC2 does
not change effect regions, so this stays as is.

**D8-D10 (from the F01 table):**

| Item | Class | Decision |
|---|---|---|
| D8 Splash@128 feet ~1.2 px below the ground line | Art (optional) | Below one CSS px at play size; accept, or correct the 128 pivot in a later art pass. |
| D9 manifest `atlas`/`source` paths not resolvable | Integration (renderer/catalog) | Closed: `catalog.js` owns the paths; manifest paths are never read. |
| D10 Sunny looks wider than the collision body | Renderer | Closed: the identity-coloured collision ring under each body shows the real hitbox. |

Superseded for Berry by Art RC2.1 (section 9).

## 9. Art RC2.1 Berry patch and F02 closure (2026-12-08)

**Patch:** `runly-bump-art-rc2.1-berry-patch.zip` (sha256 `3d405069…e19f`), CRC clean, its `checksums.sha256` verified
(7/7). Only the four Berry files were imported; `README.md`, `validation.json` and `reference/` stay outside the repo.
Mint RC2 and every other file are unchanged.

**Independent check (sharp, decoded RGBA, every region of both manifests):** at 128 and 256, 16 of 17 Berry regions
are pixel-exact RC1 and `berry_expr_flattened_sad` is pixel-exact RC2 (472 / 1868 RGB pixels differ from RC1, alpha
identical). Both manifests are byte-identical to RC1 (this is the restored geometry, not a versioning error); their
hashes equal the original F02-C pins.

**Art decisions recorded (owner, 2026-12-08):** D4 mirrored `front_left` accepted for now; D5 approved (Berry and
Mint); D7 original dizzy pose restored, replacement deferred; D8 accepted; D1-D3 and D9-D10 keep the F02 renderer
solutions. No character was regenerated. D4/D7/D8 do not block development.

**D6, Berry victory (evidence):** the renderer draws `victory` in exactly one place, `drawActor` in
`render/renderer.js`: one `drawImage` of the body region `berry_pose_cheer_big` (from the manifest `clips.victory.body`)
and one `drawEffect` of `berry_fx_splash_center_small` (layer `front`, anchor `body-centre`, alpha `fxOpacity` 0 → 0.99
→ 0 over 1400 ms). The 256 crop of `berry_pose_cheer_big` holds the body and yellow celebration strokes only, no
ground splash; the pink splash ring is the separate effect region. **No duplicate: Berry keeps its separate effect**;
the policy still suppresses only Grape and Sunny. The F02 sim never selects `victory` (no match end yet), so in game
this path first runs in F03.

**Provenance of the runtime files in `assets/games/bump/`** (pinned in `SOURCE.sha256`, 28 entries, now one canonical
`<hash> *./path` format):

| Files | Art version |
|---|---|
| Berry atlases 128/256 | Art RC2.1 (RC1 pixels + RC2 defeat region) |
| Berry manifests 128/256 | RC1 bytes (geometry of RC2.1) |
| Mint atlases + manifests | Art RC2 (D5) |
| `art-render-policy.json` | Art RC2 |
| Splash, Grape, Sunny, arena, sky, arena contract | Founder E09 RC1 (byte-identical in RC2) |

Rollback of the patch: restore the four Berry files and their hashes from `745be5e3e`.

**Validation (emulation on this machine; no physical device)**
- Founder Family Lab with RC2.1 Berry swapped in (atlases + embedded RC1 Berry data), Chromium/Firefox/WebKit, 128
  and 256: Berry idle in all 8 directions, walk `front_left`, run `left`, `stunned`, Berry/Mint `defeat`, victory of
  all five (84 captures, zero page errors, zero failed requests). Berry reads as one character in every direction and
  in motion; the dizzy pose is the RC1 one; defeat puddles are the character's own colour; victory shows one splash
  per character.
- Cache invalidation: rebuilt Berry atlases got new content-hashed URLs (`berry-128-D0kYx4Y-`, `berry-256-gR4gvTLM`
  vs RC2 `C5egYDbi`/`D_qnCaiz`); Mint URLs unchanged (same bytes), so browsers keep them.
- `bump.test.js` 9/9, sim 14/14, Orbit/shared games unit tests 21/21.
- `verify-runly-bump-lab.mjs` 139/139 (7 profiles), `verify-mirai-orbit.mjs` 25/25, `verify-mirai-orbit-mobile.mjs`
  12/12 (WebKit iPhone 13), `verify-mirai-game-u6.mjs` (Saltos) 12/12; private API 4090 + preview 5290, both stopped
  afterwards.

**F02 status: closed.** Every F02 exit criterion owned by this phase is met (section 7). Carried forward, by the F01
roadmap, to F03 exit: phone frame budget on a real mid-range phone and the physical phone check. Carried to F06: art
certification (D4/D7 replacements). Next milestone: F03 Last Bump Standing + bots
(`docs/superpowers/specs/2026-12-08-runly-bump-f03-last-bump-standing-design.md`).
