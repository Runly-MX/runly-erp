# Runly Bump F03 implementation plan

Spec: `docs/superpowers/specs/2026-12-08-runly-bump-f03-last-bump-standing-design.md`. Work on `main`, one commit per
subphase, no push, no publication. Each task lists its exit check.

## F03-A Mode (`apps/shared/games/bump/modes/`)

1. `last-bump-standing.js`: phases, round seeds, eliminations/placements, draws, round cap, M3 bound, events; state in
   `st.mode`; `STATE_VERSION`/`SNAPSHOT_VERSION` 2 with snapshot round-trip.
2. Tests: transitions, draw on simultaneous falls, cap, replay hash across rounds and snapshot/restore, characterId
   permutation gives identical per-slot outcomes.
   Exit: `node --test apps/shared/games/bump/__tests__/*.test.js` green (F02 tests still pass).

## F03-B Bots (`apps/shared/games/bump/bots/`)

3. `levels.js` tables, `brain.js` (delayed perception ring buffer, intent, edge awareness, Bump/Brace choice); F02 lab
   bots kept for the lab.
4. Tests: bots never touch `st.rng`; 200 seeded bot-only matches end within the bound; slot fairness; Hard beats Easy
   in most of 100 1v1 matches.
   Exit: tests green; run time of the 200-match test under 10 s.

## F03-C Client match flow (`apps/desktop/src/games/bump/`)

5. `BumpGame.jsx` setup -> match -> results, `hud/*` with `@runly/ui`, records via `gameStore`, catalog entry still
   behind the labs flag, lab reachable as a developer option.
6. `render/animation.js`: victory/defeat from the mode phase; unit test that the winner gets `victory` and the D6
   policy holds.
   Exit: lint, `pnpm build:web`, bump tests green.

## F03-D Sound and reduced motion

7. `audio.js` (Web Audio cues: countdown, bump, hit, blocked, fall, round end, match end), shared sound preference,
   suspend on pause/background, close the context on exit.
8. Reduced motion wiring (media query + setting) in renderer and HUD.
   Exit: unit test of the cue map and gating; manual check in a preview.

## F03-E Validation and closure

9. `scripts/verify-runly-bump-f03.mjs` (12 cases, private API 4090 + preview 5290), F02 lab script, Orbit, Saltos.
10. Report `docs/games/RUNLY_BUMP_F03.md`: results labelled by environment, measured budgets, open items (physical
    phone check by the owner), exit criteria table; `RUNLY_GAMES.md` row.
