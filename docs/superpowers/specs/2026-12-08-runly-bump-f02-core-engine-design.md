# Runly Bump F02: core engine, physics, 2.5D renderer and integrated lab

Date: 2026-12-08. Status: **approved scope** (owner accepted F01 + E09 addendum and decisions P1, P2, P3, P5, P9, P10,
P11). Source report: `docs/games/RUNLY_BUMP_F01.md` (sections 4, 6, 11.4, 11.7).

## 1. Goal

An integrated lab inside Runly Games where a person controls any of the five original Bumpies (Splash, Berry, Mint,
Grape, Sunny) with real physics: movement, Bump, Brace, collisions, tile support, falls, ring collapse and sudden death,
with up to seven test participants. Not in F02: competitive rules (winner, rounds, results), definitive bots, network
play (F04/F05), audio, Art Pack RC2.

## 2. Decisions

### 2.1 Approved by the owner

| # | Decision |
|---|---|
| P1 | `ws` as a direct API dependency for the pilot, behind a transport boundary (F05). F02 only defines the snapshot/input contract |
| P2 | Art Pack RC2 in parallel; art defects never block the sim |
| P3 | Same-company authorized users only in V1 |
| P5 | Universal Brace indicator drawn by the renderer, identical for every character |
| P9 | Collapse stops at ring 1 (7 tiles); sudden death follows. The central crystal is retired deterministically during that transition |
| P10 | Physical radius 0.5 for every character, one central constant |
| P11 | Arena radius 3 (37 tiles) for up to 8 participants |

### 2.2 Recovered from F01, still pending (none blocks F02)

| # | Content (F01 §8) | Recommendation | Consequences | F02 impact |
|---|---|---|---|---|
| P4 | Permission model: who may play Bump and who may host multiplayer | Every active member, like Saltos/Orbit; a company-level switch to disable **multiplayer** | No new RBAC permission; F05 adds one company setting (default on) checked at room creation. If rejected, F05 needs a permission in `permission-catalog.js` + seed + role UI | None: the lab is offline and hidden (section 9) |
| P6 | A player disconnected in a **cooperative** mode after the grace period | A bot takes over the slot | Bots must exist server-side with the same inputs a person has (already the design); the match continues. Alternative: the slot is eliminated, which can make coop modes unwinnable | None: bots in F02 already produce plain inputs |
| P7 | Do multiplayer results feed a ranking or leaderboard | Not in V1; the server stores results (seed, input-log hash) for history only | No ranking UI or anti-cheat scoring in V1; adding a ranking later needs signed server results (already planned) | None |
| P8 | Where the archival packs (master E09 247 MB, family 151 MB, art vault 23 MB) live | Outside Git, in the owner's archive storage | Repo only keeps runtime files; anyone rebuilding art needs the archive | None: only runtime files are imported |

## 3. Architecture

```
apps/shared/games/bump/            pure: no DOM, Canvas, clock, network or services; imported by desktop now, API in F05
  constants.js                     every physics/timing value, one table, identical for every character
  input.js                         input frame: normalize, quantize, sequence
  arena.js                         flat-top axial hex geometry, support, ring collapse, crystal
  arenas.js                        arena registry (crystal-islands@1 geometry + rules data)
  physics.js                       movement integration, body-body and body-obstacle collisions
  sim.js                           create / setInput / step / takeEvents / collapse controls / hash
  snapshot.js                      snapshot + restore (server contract), protocol constants
  bots.js                          lab test participants (produce input frames only)
apps/desktop/src/games/bump/
  BumpLab.jsx                      full-viewport shell (Radix Dialog root, Orbit pattern): loop, lifecycle, panels
  LabPanel.jsx, TouchControls.jsx  settings/inspector panel; joystick + Bump/Brace buttons
  catalog.js                       characters@1 and arena-art@1 (paths, effect anchor/layer table, identity palette)
  assets.js                        lazy URLs (?no-inline), manifest chunks, image cache with release
  render/*.js                      projection, animation (pure), identity, renderer (Canvas 2D)
  controls.js                      keyboard map and joystick math (pure)
apps/desktop/src/assets/games/bump/  runtime-only files from Founder E09 RC1 (section 7)
```

The sim never imports the renderer or catalog; the renderer never changes sim state (no physics in the renderer).

## 4. Simulation

### 4.1 Clock and determinism

- Fixed step `DT = 1/60`, integer `tick`. Time only advances by ticks; the client uses the shared `createFixedStep`
  accumulator (`dt: 1/60`). Render frame rate never changes sim speed (**resolves L1**). A frame longer than the cap
  (0.25 s) is dropped rather than replayed, as in Orbit; this is the only frame-time dependency and only on the client.
- Arithmetic restricted to `+ - * /` and `Math.sqrt`, `Math.min/max/abs/floor/round` (IEEE exact in every engine): no
  `Math.hypot`, trig or `Math.random` in the sim. Same seed + same input log = same state hash on V8, JSC, SpiderMonkey.
- Seeded xorshift32 RNG in state (spawn order). Bots keep their own RNG so they never perturb the sim RNG.

### 4.2 Input frame

`{ seq, mx, my, buttons }`: `mx, my` quantized to integers in [-127, 127] (vector length clamped to 127, NaN = 0),
`buttons` bitmask `BUMP=1, BRACE=2` (other bits dropped), `seq` uint32 increasing; a frame with `seq <= lastSeq` is
ignored. The last accepted frame is held until replaced (server convention). Actions trigger on the rising edge of a
button. World axes: `x` right, `y` toward the camera (screen down); stick up = `my < 0`.

### 4.3 Participants

`{ slot 0-7, characterId (cosmetic), name, x, y, vx, vy, fx, fy (facing unit vector), state, stateTicks,
bumpCooldown, braceCooldown, stun, alive, falls, lastSeq, held input }`. States: `idle | move | charge | dash | brace |
stunned | falling | out | respawn`. All characters share one physics table (radius 0.5, equal mass).

### 4.4 Movement and friction

Velocity approaches the target `input * maxSpeed` (`maxSpeed 3.2 u/s`, x0.4 while bracing, 0 while charging, stunned,
falling) with a per-tick change limit: `accel 22 u/s²` with input, `friction 14 u/s²` without, `knockDecel 10 u/s²`
while the speed exceeds `maxSpeed` (knockback decays smoothly instead of being cut). Absolute speed cap 20 u/s.

### 4.5 Bump and Brace

- Bump: charge 5 ticks (rooted) → dash 11 ticks at 8.5 u/s along facing; cooldown 54 ticks from the press. One hit per
  target per dash. Hit: target knockback `7.5 * suddenDeathMultiplier` along the contact normal, stunned 21 ticks; the
  dasher's dash ends with a light recoil (1.2 u/s).
- Brace: 39 ticks, cooldown 72 ticks, speed x0.4, cannot Bump while bracing. A braced target takes `x0.35` knockback and
  no stun; the dasher is recoiled (4 u/s) and stunned 12 ticks (`blocked` event).
- Head-on dashes: both take `0.6 x` knockback, light stun.

### 4.6 Collisions

Circle-circle, equal mass, pairs in slot order, 3 positional relaxation iterations per tick (separation split evenly),
one velocity response per pair per tick (restitution 0.2 for non-dash contact). Simultaneous multi-body contact is
order-independent in outcome class (tested) and deterministic in values. Max displacement per tick 0.33 < radius: no
tunnelling (tested at the worst case: dash into knockback x2.5). Falling, out and respawning bodies do not collide.
Crystal: static circle r = 0.65 at the origin while active; bodies are pushed out fully and lose the inward normal
velocity (restitution 0.3).

### 4.7 Arena, support and collapse (contract E09, geometry only)

- Flat-top axial tiles from `(q, r)` only: centre `x = 1.5q`, `y = √3(r + q/2)`, ring `max(|q|,|r|,|q+r|)`,
  circumradius 1. Art never decides support or collision.
- Support of a body = its centre sample. The candidates are the rounded axial tile and its 6 neighbours; the point is
  supported if any candidate containing it (edge tolerance 1e-6) is `stable` or `warning` (shared-edge rule of the
  contract). Unsupported → `falling` 36 ticks → `out` (lab option: respawn after 60 ticks on the first free supported
  spawn, in slot order).
- Tile states: `stable → warning (72 ticks, supports) → breaking (27 ticks, no support) → gone`. Collapse acts on the
  outermost ring above `minRing = 1` and only when no ring is already collapsing. Automatic collapse every N ticks is a
  sim config (lab: 480 ticks); manual collapse is a sim command, so the lab button and a future server tick use the same
  code. Tile restore is a lab-only command.
- **P9 / L4**: when the last collapsible ring (ring 2) starts its warning, the crystal enters `retiring` for exactly the
  warning + breaking ticks and becomes `gone` on the same tick ring 2 becomes `gone`; that tick starts sudden death.
  The 7 tiles of ring 0-1 remain, so actors can stand on the centre tile.
- Sudden death: knockback multiplier `1 + 0.25 * floor(ticksSince / 300)`, capped at 2.5. Deterministic; no winner
  logic in F02 (F04 decides the end condition).

### 4.8 Events

Drained by the view: `bump`, `hit {by, target, impulse, nx, ny}`, `blocked`, `clash`, `brace`, `fall`, `out`,
`respawn`, `ringWarning {ring}`, `tileGone`, `crystalRetiring`, `crystalGone`, `suddenDeath`.

### 4.9 Snapshot contract (for F05)

`snapshot(state)` returns plain JSON: `{ v: 1, arenaId, contractVersion, tick, rng, tiles: "<one state char per tile
in canonical order>", tileTicks, crystal, collapse, suddenDeath, players: [...] }` with no events and no functions;
`restore(snapshot)` rebuilds a state that steps identically (tested). Server plan: 60 Hz step, snapshot every 3 ticks
(20 Hz), input messages `{ seq, mx, my, buttons }` at ≤ 30 Hz. Nothing here trusts client positions or results.

## 5. Renderer (Canvas 2D, 2.5D)

- Projection from the contract: orthographic, `yCompression 0.57`, centre `(0.5, 0.49)`, fit
  `min(w / (3R + 3.6), h / (2√3 R · 0.57 + 3.8))`, computed from the canvas size in both orientations.
- Draw order from the contract: sky (cached layer per size), falling actors behind terrain, tiles sorted by y, inspector
  ground layer, supported actors + crystal sorted by y, front effects, identity markers.
- Interpolation: positions drawn at `prev + (cur - prev) * alpha` from the fixed-step remainder.
- Animation derived from sim state only (speed → idle/walk/run; charge, dash, brace, stunned, falling, respawn;
  hits from events → light_hit/heavy_hit). Direction = facing quantized to the 8 contract sectors. Procedural keyframes
  from the manifest (`sx, sy, dy, rotation, opacity, fxOpacity`); reduced motion keeps scale 1, rotation 0, dy 0.
- Effects: semantic anchor/layer table per effect kind in the catalog (`ground-centre | body-centre | trail-back`,
  layer `ground | back | front`), so the body pivot shared by RC1 effect regions (D1, D2) is ignored. Region names are
  read from manifests; **no crop coordinates in code** (RC2 compatible: new manifests, same names).
- Brace indicator (P5): renderer ring at the true collision radius plus a front arc, same for every character.
- Identity (L5): per slot a colour from an 8-colour palette **and** a shape (circle, square, triangle, diamond,
  pentagon, hexagon, star, cross) with the slot number, drawn as ground ring + head badge + name tag. Distinct even with
  eight copies of one character.
- Quality: `standard` (256 atlases, DPR cap 2) and `light` (128, DPR cap 1.25); `auto` = light on small viewports or
  when `frameStats` reaches `balanced`. Tier lowers DPR further and drops mist/particles; never the sim.
- Excluded at runtime: `collapse-square-*` frames, every reserved prop, the island bases, the E05 simulated
  transparency and the RGB checkerboard sheets (not imported).

## 6. Lab (F02-D)

- Entry `bump` in the Runly Games catalog, **hidden unless** a development build or the local flag
  `localStorage["runly.games.labs"] = "1"`: if another session publishes `main`, people do not see an unfinished game.
- Full-viewport dialog (Orbit pattern): Escape/P pause, Back pauses, blur/visibility/pagehide pause and clear held
  input, `touch-action: none` + `overscroll-behavior: none` (no page scroll), nothing loads before opening.
- Controls: WASD/arrows, Space = Bump, E or Shift = Brace (repeat ignored). Touch: analog joystick (zone ≥ 120 px,
  knob 56 px) and Bump/Brace buttons ≥ 64 px; every control ≥ 44 x 44 CSS px (**L2**).
- Layout: canvas fills the viewport; settings in a side panel ≥ 900 px wide, otherwise a sheet toggled by a button;
  the camera fit uses the canvas size, so portrait and landscape both frame the whole arena (**L3**).
- Panel: character (5), participants 1-8, test behaviour (still / wander / bump), quality (auto/standard/light),
  crystal, auto collapse, respawn, collapse ring now, restore, reset, pause, single tick step, render frame cap
  (free/30/20, to demonstrate L1), inspector (collisions, pivots, velocities/impulses, tiles), stats (tick, sim time vs
  real time, fps, p95, tier, quality, loaded images, estimated decoded MB).
- Test state on the canvas as `data-*` attributes (no `window` handle), per `RUNLY_GAMES.md`.

## 7. Assets

Imported after `sha256sum -c` against the E09 `checksums.sha256`: per character `<id>-128.webp`, `<id>-256.webp`,
`manifest-128.json`, `manifest-256.json` (Splash flattened out of its nested folder); arena `arena-128.webp`,
`arena-256.webp`, `sky-840.webp`, `sky-1600.webp`, `manifest-128.json`, `manifest-256.json`, `arena-contract.json`
(≈ 6.5 MB). A pinned `SOURCE.sha256` and a test keep them byte-identical to E09. Not imported: `bumpy-contract.json`
(values live in `constants.js`), labs, docs, archives, JPG compositions, ZIPs. Nothing in `public/`.
WebP through `import.meta.glob(..., { eager: true, query: "?no-inline" })` (URLs only), manifests through a non-eager
glob (one small chunk per file, fetched by selection and quality). Repeated characters share one image.

## 8. Validation (F02-E)

- `node --test` for sim (determinism across frame splits, 8 bodies, simultaneous contacts, extreme inputs, tunnelling,
  support on shared edges, collapse order, P9, sudden death, snapshot round trip, equal physics per character) and for
  desktop pure modules (catalog vs manifests, animation selection, projection fit, joystick).
- Browser script `scripts/verify-runly-bump-lab.mjs` on a production build: Chromium, Firefox, WebKit; desktop,
  phone portrait and landscape; Home makes 0 Bump requests; only the chosen quality and characters load; sim/real
  ratio ≈ 1 at free, 30 and 20 fps caps; controls ≥ 44 px; no overflow; collapse → 7 tiles + sudden death; close
  releases (no rAF, canvas 0, images released); Orbit and Saltos still open. Results labelled as emulation or software
  raster, never as physical devices.

## 9. Out of scope / risks

Out: winner/rounds, definitive bots, network, audio, RC2 art, MirAI/Aqua/Peach/Pearl. Risks: Canvas cost on WebKit
software raster (measured, mitigated by light quality and tiers); physics numbers are first values to tune in play
tests (all in `constants.js`); RC1 effect pivots (worked around by the anchor table).

## 10. Rollback

Each subphase is its own commit. Rollback = revert the F02 commits; the only edits outside new folders are one catalog
entry, one `lazy()` line in `MiraiGameHost.jsx` and the catalog filter, all removable without touching Saltos or Orbit.
