# Runly Bump F03: Último en pie (Last Bump Standing) + bots

Status: implementation closed 2026-12-09, unpushed. Spec `docs/superpowers/specs/2026-12-08-runly-bump-f03-last-bump-standing-design.md`,
plan `docs/superpowers/plans/2026-12-08-runly-bump-f03-last-bump-standing.md` (both `8d34425cb`). Owner approved M1-M7
on 2026-12-09; P4/P6/P7/P8 stay open and do not affect this offline mode. Art base: Founder Edition Art Pack RC2.1 (no
art imported or regenerated in F03). The game stays behind the labs flag (M6).

## 1. Commits

| Commit | Subphase | Content |
|---|---|---|
| `98b927d58` | F03-A | `modes/last-bump-standing.js` (pure match/round machine in `st.mode`), sim/snapshot v2, `config.frozen`, 9 tests |
| `abe714e9e` | F03-B | `bots/levels.js` + `bots/brain.js` (fair brain over delayed public state), 6 tests |
| `c8178a9fc` | F03-C | `BumpGame.jsx` (setup, match, results, rematch, pause), `match.js`, `hud/*`, victory/defeat poses, catalog entry and wins record |
| `2e0f3993b` | F03-D | `audio.js` (Web Audio cues, shared preference, mute), reduced motion wiring |
| (this commit) | F03-E | Verification + balance scripts, fixes found by them, Normal tune, this report |

## 2. What exists

- **Mode (apps/shared, server-ready)**: countdown (3 s, sim not stepped, held buttons swallowed) -> playing -> round end
  (2.5 s, arena frozen, inputs zeroed) -> next countdown or match end. Collapse every 480 ticks (configurable), P9 sudden
  death from F02, no respawn. Placement = 1 + participants who outlasted you (same tick = shared place). A round with no
  survivor or reaching 7200 ticks is a draw (no win). First to `roundsToWin` (1/2/3, default 2). Bound: `2 * roundsToWin
  + 1` rounds; then standings (wins, then placement points); a tie at the top is a **draw with a shared first place**,
  never an arbitrary winner. Round seeds derive from the match seed; the match replays from `(seed, inputs)`.
- **Bots**: one brain, three tables in `levels.js` (reaction 18/10/5 ticks, aim noise, Bump range/rate, Brace chance
  0/0.3/0.7, warning-tile avoidance, landing check, edge hunting and centre bias for Hard). Same input frame as a person
  through `setInput`; opponents and terrain read from a ring buffer `reactionTicks` old; own RNG; no notion of which
  slot is a person (no targeting of the human), no physics shortcut, no cooldown bypass.
- **Client**: setup (five original Bumpies with live portraits, 1-7 bots, difficulty, rounds, quality, reduced motion;
  remembered per company and person), countdown, HUD (round, standing count, sudden death, scoreboard badges with colour
  + shape + number and win pips), round banner with victory/defeat poses, results (standings, Revancha, Configurar,
  Salir), pause overlay (focus to "Seguir", back to the stage on resume), keyboard and touch controls from F02, sound
  switch, lab reachable from setup (developer option). The renderer plays `victory` for the round winner from the mode
  phase; D6 policy (`clipEffect`) applies on the arena and on portraits. Local record: matches played and won; the
  catalog shows "Partidas ganadas".
- **Sound**: synthesized cues (countdown, go, own Bump, hits, blocks, falls, ring warning, sudden death, round and match
  end), off until the shared MirAI game sound is on, suspended on pause, context closed on exit.

## 3. Tests

`node --test apps/shared/games/bump/__tests__/*.test.js apps/desktop/src/games/bump/__tests__/*.test.js apps/desktop/src/games/shared/__tests__/*.test.js`: **52/52** (6.0 s).

| Area | Evidence |
|---|---|
| Phases, countdown ignores input, held button does not fire | mode.test |
| Draw on simultaneous falls; shared places | mode.test (`[4,1,1,1]`, no wins) |
| Round cap 7200 ticks -> draw, survivors share 1st | mode.test (cap 600 in test) |
| First to N; M3 bound with valid draw (no arbitrary winner) | mode.test (all-draw match: 3 rounds, winner null, places `[1,1]`) |
| Determinism across rounds, JSON snapshot mid-match (round 2+) | mode.test (equal hashes) |
| Characters cosmetic | mode.test (permuted ids, identical outcome) |
| No DOM/clock/unseeded random/engine-dependent math in mode and bots | mode.test static check |
| Bots read only, never touch `st.rng`, frames within person bounds | bots.test (600 ticks, hash unchanged per think) |
| Reaction delay | bots.test |
| 200 bot-only matches (2-8 players, mixed levels, first to 3) end in bound, < 10% draws, nobody idle | bots.test (~2.5 s) |
| Slot fairness: 200 Normal 4-player matches, no slot > 2x share | bots.test |
| Hard beats Easy (100 1v1, both slots) | bots.test (>= 70; balance run: 200/200) |
| Winner `victory`, eliminated `defeat`, draw cheers nobody; D6 Grape/Sunny suppressed, Berry kept | match.test |
| 8-participant full match through the client runner; rematch independent | match.test |
| Same sim speed at 30/60/144 fps | match.test (±1 tick over 5 s) |
| Cue map and sound gating; dispose closes the context | audio.test |

## 4. Balance (automated full matches)

`node scripts/bump-f03-balance.mjs --seeds=200` (46.8 s, node, deterministic). First to 2.

| Lineup | Unfinished | At round bound | Drawn rounds | Round s p50/p90/max | Idle bot samples | Out pushed/self | Wins by slot |
|---|---|---|---|---|---|---|---|
| Easy x2 | 0 | 0 | 1.0% | 11.9/18.4/21.4 | 2.7% | 460/51 | 107 93 |
| Normal x2 | 0 | 0 | 0% | 9.3/17.2/23.6 | 2.7% | 480/4 | 108 92 |
| Hard x2 | 0 | 0 | 0% | 5.6/10.4/16.4 | 5.7% | 493/0 | 103 97 |
| Normal x4 | 0 | 18 | 0% | 10.5/17.3/23.6 | 2.2% | 1851/75 | 49 45 58 48 |
| E,N,H,N | 0 | 3 | 0% | 9.4/13.5/18.7 | 2.8% | 1597/56 | 0 17 152 31 |
| Easy x8 | 0 | 75 | 0.5% | 18/20.8/25.7 | 2.0% | 4572/794 | 21 14 23 26 29 24 26 35 (+2 drawn) |
| Normal x8 | 0 | 84 | 0% | 13.6/17.8/24.3 | 2.6% | 5260/284 | 24 21 30 22 29 21 18 31 (+4 drawn) |
| Hard x8 | 0 | 77 | 0% | 11.3/14.6/23.9 | 4.7% | 5354/113 | 21 20 23 33 16 20 28 36 (+3 drawn) |
| Hard vs Easy | 0 | 0 | 0% | 3.7/5.9/11.3 | 5.5% | 405/0 | 200 0 |
| Hard vs Normal | 0 | 0 | 0% | 5.9/10.1/15.1 | 3.7% | 504/3 | 135 65 |
| Normal vs Easy | 0 | 0 | 0% | 4.6/9.2/17.2 | 4.4% | 399/6 | 200 0 |

Scripted person (slot 0, instant reactions) vs 3 bots of one level, fair share 25%:

| Policy | vs Easy | vs Normal | vs Hard |
|---|---|---|---|
| Idle | 0% | 0% | 0% |
| Camp the centre | 1% | 0% | 0% |
| Camp + Brace on cooldown | 1% | 0% | 0% |
| Chase nearest + Bump on cooldown | 98% | 63% | 11% |

Reading: no stalls (no round reached the 120 s cap; longest 25.7 s, the collapse drives every round), drawn rounds ≤ 1%,
no idle bots, eliminations come from Bumps (self-falls mostly Easy, by design). Passive play never wins, so there is no
camping exploit; the only strong strategy is the intended one (aggression), and Hard resists it. With 8 players about
40% of first-to-2 matches reach the 5-round bound and end on standings (rare drawn matches): expected, and the reason M3
exists. **Tune made**: Normal `bumpRate` 0.22 -> 0.35 (the perfect-reaction chaser won 76% against Normal; now 63%;
4-Normal slot spread 58/39/50/53 -> 49/45/58/48). Fun is not measurable here: owner play tests remain the judge (all
numbers in `levels.js`).

## 5. Browser verification (Playwright, this machine: emulation, software raster)

`scripts/verify-runly-bump-f03.mjs` on a private API 4090 + `vite preview` 5290: **354/354 checks**. 13 cases: desktop
Chromium 4 players, then Chromium Pixel 7 and WebKit iPhone 13, portrait and landscape, 2/4/8 participants (the mode needs
a rival, so the plan's "1 participant" is the person + 1 bot). Each: Runly start requests no Bump file; setup controls
≥ 44 px and named; no overflow; Hard bots, first to 1: countdown -> playing -> round banner -> match end -> results
(buttons inside the viewport, focus on Revancha, every participant listed) -> rematch (round 1, still one loop) ->
close (0 rAF/s after, loop counter 0, canvas gone), zero console errors. Plus input (touch Bump / keyboard move + Bump),
blur pause with frozen ticks, focus to "Seguir" and back to the stage. Desktop adds sound toggle, light quality, reduced
motion (switch defaults to the media query; no pop animation), lab from setup, catalog wins record, Orbit and Saltos.

| Case | Quality | sim/real (2.5 s window) | fps (rAF) | frame p95 |
|---|---|---|---|---|
| Chromium desktop | standard | 0.999 | 60 | 16.7 ms |
| Chromium desktop | light | - | 60 | 16.7 ms |
| Pixel 7 portrait 2/4/8 | light | 1.000 / 0.998 / 1.075* | 60 | 16.7-16.8 ms |
| Pixel 7 landscape 2/4/8 | light | 1.000 / 1.095* / 1.096* | 60 | 16.8 ms |
| iPhone 13 portrait 2/4/8 | light | 1.005 / 0.994 / 1.002 | 27.6-30.9 | 42-47 ms |
| iPhone 13 landscape 2/4/8 | light | 0.991 / 1.000 / 1.000 | 28.2-31 | 46-47 ms |

\* The window opens right after a screenshot stall; the fixed step catches up the stalled ticks (≤ 250 ms) inside it.
Frame-rate independence is proven by the unit test (30/60/144 fps) and the WebKit rows (≈ 28 fps, ratio 1.00).
WebKit numbers are software raster in emulation, as in F02 (26 fps); they are not phone results.

F02 lab regression (`scripts/verify-runly-bump-lab.mjs`, lab now opened from setup): **139/139**, including Orbit and
Saltos.

## 6. Defects found and fixed in F03-E

| Defect | Fix |
|---|---|
| 8 participants on a landscape phone (412 px): results card taller than the screen, Revancha off-screen | Card capped to the viewport; standings scroll between a fixed header and fixed buttons; check added |
| Closing the game from the lab left Runly's `#root` hidden (blank app) | BumpGame hides the root only while it is not showing the lab (one owner at a time) |
| Difficulty description shown twice in setup | Single description |

## 7. Exit criteria

| Criterion | State |
|---|---|
| Mode pure, in apps/shared, snapshot-safe, deterministic | Met (tests) |
| Draws (simultaneous, cap), round bound, valid draw at the bound | Met (tests) |
| Collapse + sudden death drive rounds to an end | Met (balance: max round 25.7 s, 0 caps) |
| Three bot levels differ in reaction, aim, danger, tactics; fair inputs | Met (tests + balance) |
| Bot-only matches end; fairness; Hard > Easy; no idle bots | Met (tests + balance) |
| Up to 8 participants | Met (unit + 4 browser cases) |
| Sim speed independent of FPS | Met (unit + browser) |
| Pause, focus loss, input clearing, focus management | Met (browser, 13 cases) |
| Rematch without duplicated loops/listeners; release on close | Met (browser, 13 cases) |
| No Bump asset requests during Runly start | Met (13 cases) |
| Saltos and Orbit regression | Met |
| Sound (synthesized), mute, reduced motion | Met (unit + desktop browser); audible check by ear not automated |
| Phone budget (F01 §6: p95 ≤ 22 ms mid-range phone) and heat after 3 matches | **Not done: needs the owner's physical Android + iPhone.** Emulation only above; no mobile certification is claimed |

## 8. Open items

- Physical phones (owner): one mid-range Android and one iPhone, frame p95 and heat after 3 matches, touch feel.
- Play tests for fun and bot balance (numbers in `levels.js`); sound by ear.
- D4 (Berry mirrored front_left), D7 (Berry stunned pose deferred), D8 (Splash pivot) accepted, not blocking.
- P4, P6, P7, P8 pending; needed from F04 (network) on.
- Next playable milestone: **F04, authoritative server + rooms** (F01 roadmap §9): the server runs `modes/last-bump-standing.js`
  and `bots/brain.js` unchanged at 60 Hz with the v2 snapshot contract, clients send input frames only. Starts only when
  the owner asks.
