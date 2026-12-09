# Runly Bump F03: Last Bump Standing + bots

Status: proposed 2026-12-08. Source: F01 roadmap (`docs/games/RUNLY_BUMP_F01.md` §9) and the closed F02
(`docs/games/RUNLY_BUMP_F02.md`). Offline only: one device, people + bots. No network, rooms, ranking, new art,
expansions or new arenas.

## 1. Goal

Turn the F02 engine into the first playable mode: a match of rounds where the last Bumpy standing wins the round,
against 1-7 bots at three difficulty levels, with setup, HUD, results, sound and reduced motion. The mode is pure and
lives in `apps/shared/` so the F04 server runs the same code.

## 2. Decisions

Owner-approved decisions P1-P3, P5, P9-P11 and the art decisions of 2026-12-08 (D4/D7/D8 accepted or deferred, D5 and
D6 applied) stand. P4, P6, P7 and P8 do not affect an offline mode. Taken here (recommendations, reversible):

| # | Decision |
|---|---|
| M1 | A match is first to `roundsToWin` round wins (1, 2 or 3; default 2) |
| M2 | A round with no survivor (simultaneous last falls) or reaching the round cap is a **draw**: nobody scores |
| M3 | Termination guarantee: at most `2 * roundsToWin + 1` rounds; then standings decide (round wins, then total placement points, then shared place). Round cap 120 s (7200 ticks) |
| M4 | Auto-collapse every 8 s (480 ticks) from the end of the countdown; P9 sudden death as in F02. No respawn in this mode |
| M5 | Bots never cheat: same input frames as a person, read only the public state, own RNG, reaction delay per level |
| M6 | The game stays behind the labs flag (`runly.games.labs=1` or DEV) until the owner authorizes publication (F07) |
| M7 | Sound is synthesized with Web Audio (no audio package exists for Bump), gated by the shared MirAI game sound preference like Orbit and Saltos |

## 3. Architecture

```
apps/shared/games/bump/
  modes/last-bump-standing.js   pure match/round state machine over sim.js (state in st.mode, snapshot-safe)
  bots/                         levels.js (easy/normal/hard tables), brain.js (perception + intent), F02 lab bots kept
apps/desktop/src/games/bump/
  BumpGame.jsx                  setup -> match -> results; lab stays reachable from a developer option
  hud/ (Countdown, RoundBanner, Standings)   @runly/ui primitives, Spanish copy
  audio.js                      procedural cues, mute via the shared preference
  render/animation.js           victory/defeat clips selected from the mode phase (renderer still never writes state)
```

The sim keeps its F02 contract; the mode drives it through `create`, `setInput`, `step`, `collapseRing` and reads
`takeEvents`. Rendering stays a pure reader. `STATE_VERSION` and `SNAPSHOT_VERSION` go to 2 because `st.mode` joins
the state.

## 4. Mode (pure)

Phases: `countdown (180 ticks, inputs ignored) -> playing -> roundEnd (150 ticks) -> countdown | matchEnd`.

- Round start: fresh arena and spawns from the F02 spawn rule; the seed of round `n` is derived from the match seed, so
  a match replays from `(seed, inputs)`.
- Elimination: a participant is out when the sim marks it `out`. Placement in the round = reverse order of
  elimination; ties on the same tick share the place.
- Round end: one participant left (winner), none left (draw), or the round cap (draw). Points: round win counts for
  M1; placement points (`n - place`) only break ties in M3.
- Events: `roundStart {round}`, `roundEnd {round, winner|null, placements}`, `matchEnd {standings}`.
- All values deterministic and in the snapshot; no wall clock.

## 5. Bots

Three levels, one brain, different tables:

| Level | Reaction delay | Bump decision | Brace on incoming dash | Edge awareness |
|---|---|---|---|---|
| Fácil | 18 ticks | rare, close range only | never | flees only its own collapsing tile |
| Normal | 10 ticks | aims at the nearest target | 30% | avoids warning tiles |
| Difícil | 5 ticks | prefers targets near an edge, pushes outward | 70% | keeps to the centre, avoids lines that end off the arena |

Reaction delay = the brain sees the state from N ticks ago (ring buffer), so bots never react faster than the table.
Random choices use the bot's own RNG and never touch the sim RNG.

## 6. Client

- Setup: character for each person (repeats allowed), bot count 1-7, difficulty, rounds to win, quality. Defaults:
  3 bots, Normal, 2 rounds. Keyboard and touch controls from F02.
- HUD: round number, alive count, countdown, sudden-death marker; identity badges as in F02 (colour + shape + number).
- Round end: winner plays `victory` (D6 policy applies), eliminated participants show `defeat` in the results strip.
- Results: standings table, round wins, rematch (same settings, new seed), back to setup, exit.
- Reduced motion: `prefers-reduced-motion` or the game setting disables squash/rotation, screen shake and camera
  moves; effects fade instead of moving.
- Local records via `gameStore` (per company and person, unsigned): matches played and wins; catalog `best` shows wins.

## 7. Validation

- Unit: mode phases and transitions; draw on simultaneous falls; round cap; M3 guarantee (bot-only matches with
  `roundsToWin` 3 always end within the round bound, 200 seeds); replay `(seed, inputs) -> same hash` across rounds and
  through snapshot/restore; fairness (a) permuting characterIds gives identical per-slot outcomes, (b) 200 seeded
  Normal-only matches: no slot wins more than 2x its fair share; bots never read the sim RNG; bot level ordering (Hard
  beats Easy in most of 100 seeded 1v1 matches).
- Browser: `scripts/verify-runly-bump-f03.mjs`, 12 cases = Chromium Pixel 7 and WebKit iPhone 13, portrait and
  landscape, 1/4/8 participants: setup -> full match -> results -> rematch -> close (no rAF, listeners released), HUD in
  viewport, controls >= 44 px, budgets of F01 §6 recorded as measured. Plus the F02 lab script, Orbit and Saltos.
- Physical phone check (owner): one mid-range Android and one iPhone, frame p95 and heat after 3 matches.

## 8. Out of scope / risks

Out: network and rooms (F04), ranking (P7), new modes and art (F06), expansions, new arenas, publication. Risks: bot
balance needs play tests (all numbers in `levels.js`); WebKit software raster frame rate (F02 measured 26 fps; light
quality and tiers apply); match length on 8-player rounds (collapse cadence is one constant).

## 9. Rollback

Each subphase is one commit. Shared mode and bots are new files; client changes are the new `BumpGame.jsx` and
catalog entry, so reverting F03 leaves the F02 lab intact.
