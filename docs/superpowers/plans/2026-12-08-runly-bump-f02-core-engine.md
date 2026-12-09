# Runly Bump F02 implementation plan

Spec: `docs/superpowers/specs/2026-12-08-runly-bump-f02-core-engine-design.md`. Work on `main`, one commit per task,
no push, no publication. Each task lists its exit check.

## F02-A Spec and foundation

1. Spec + plan (this file). Exit: committed.

## F02-B Simulation and physics (`apps/shared/games/bump/`)

2. `constants.js`, `input.js`, `arena.js`, `arenas.js`, `physics.js`, `sim.js`, `snapshot.js`, `bots.js`.
3. Tests `__tests__/*.test.js`: geometry matches `arena-contract.json` (counts 19/37/61, centres, rings); shared-edge
   support; collapse order and refusal while collapsing; P9 (7 tiles left, crystal gone the tick ring 2 is gone, sudden
   death starts, centre tile holds a body); input normalization (NaN, huge, unknown bits, stale seq); movement
   reaches max speed and stops by friction; Bump hit / Brace block / head-on clash; cooldowns; fall → out → respawn;
   8 bodies stacked on one point separate without NaN; simultaneous elimination; no tunnelling at worst-case speed;
   same seed + inputs = same hash (and with snapshot/restore mid-run); equal outcome when characters are swapped.
   Exit: `node --test apps/shared/games/bump/` green.

## F02-C Renderer (`apps/desktop/src/games/bump/`)

4. Import assets (hash check first), `SOURCE.sha256` + test.
5. `catalog.js` (characters@1, arena-art@1, effect anchor table, identity palette/shapes) + test against manifests.
6. `render/projection.js`, `render/animation.js`, `render/identity.js` (pure, tested), `render/renderer.js`.
   `assets.js` + `games/shared/imageCache.js` (resolver-based, Orbit untouched).
   Exit: unit tests green; `pnpm build:web` emits Bump art only in its own chunk.

## F02-D Controls and lab

7. `controls.js` (keyboard map, joystick math, tested), `TouchControls.jsx`, `LabPanel.jsx`, `BumpLab.jsx`, `bump.css`.
8. Catalog entry `bump` (hidden unless DEV or `runly.games.labs=1`), host `lazy()` line.
   Exit: lint, build, manual smoke in a production preview.

## F02-E Validation and closure

9. `scripts/verify-runly-bump-lab.mjs` (pattern of `verify-mirai-orbit*.mjs`): engines x profiles, Home 0 requests,
   lazy loading by quality, sim/real at frame caps, collapse/sudden death, controls ≥ 44 px, release on close, Orbit and
   Saltos still open.
10. Report `docs/games/RUNLY_BUMP_F02.md` (changes, tests, metrics labelled by environment, limits, exit criteria),
    `RUNLY_GAMES.md` row for Bump.
