# Runly Bump F07-PRE: multimode readiness and candidate preservation

Status: closed 2026-12-10, local, unpushed. Founder Preview off. Last Bump Standing (LBS) candidate not approved for production.
Frozen candidate: `75a0a24ca` (closing docs `7250b28ec`). Commits of this phase come after it and are NOT part of it.

Legend: IMPLEMENTED = changed in code in this phase. PROPOSAL = design only, nothing built.

## 0. Summary

| Item | Result |
|---|---|
| Candidate preserved | IMPLEMENTED: local tag `bump-last-standing-rc-75a0a24ca` + documented worktree procedure |
| Games depends on MirAI? | Yes, one real defect: `/jugar` was only offered when MirAI was available. IMPLEMENTED fix `bc3899471` |
| Multimode audit | The engine is already mostly mode-agnostic. No rewrite needed. Three small seams identified (PROPOSAL) |
| Protocol | Snapshot v2 already carries `mode`. Additive evolution is enough. No change made |
| 403 noise | Confirmed: client polls permission-gated endpoints without checking the permission. Documented, not changed |
| Art / audio / protocol / schema | Untouched. No migration |

## 1. Preserving the frozen candidate (IMPLEMENTED)

- Local tag `bump-last-standing-rc-75a0a24ca` points at `75a0a24ca`. Never pushed. Do not move or delete it.
- Evaluated options:
  - Tag only: free, but the lab needs a working tree with built dependencies.
  - Worktree: cheap for sources; dependencies come from the pnpm content-addressable store (hard links), so no real
    duplication. Chosen.
  - Built artifact: the lab already builds web into its own dist, so a separate artifact adds nothing.
  - Docker images: the lab reuses the shared Supabase images; nothing new is built.
- Procedure (owner, on this PC):

```bash
git worktree add ../runly-bump-rc bump-last-standing-rc-75a0a24ca
cd ../runly-bump-rc
pnpm install --frozen-lockfile --offline
node scripts/bump-device-lab.mjs start
```

  Then follow `START-PHYSICAL-TESTS.md` from step 2. Remove it with `git worktree remove ../runly-bump-rc` only after
  checking that `node_modules` there is a real install and not a junction into the main checkout (a junction removal
  once wiped the main tree). Do not run the lab from main when testing the candidate: main now contains later commits.
- The lab prints and records the SHA it runs (`.e2e/bump-lab`), so a test report shows `75a0a24ca` when this is right.

## 2. Runly Games independent of MirAI

Audit of the entry points:

| Entry | Depends on MirAI/AI? |
|---|---|
| Catalog `GamesCatalog.jsx` and games (Saltos, Orbit, Bump) | No. Local code and local storage; Bump online uses its own API |
| Server access `GET /games/bump/access`, tickets, rooms, results, rankings | No. Company/person gates in `games/access.js`; no LLM, key or provider anywhere in `apps/api/src/games` |
| Invitation link `?juego=bump&sala=CODE` | No. Handled by `MiraiGameHost` (a misnomer: it is the games host, mounted in the shell) |
| Five taps on the MirAI mark | Yes, by nature (the mark only exists with MirAI). Easter egg, not an access path |
| `/jugar` slash command | **Defect**: built only inside `if (miraiAvailable)` in `universalItems.js` |
| Command palette (Ctrl+K) | **Gap**: no games command at all |
| Home / Mi espacio / user menu shortcuts | None exist. Not added (no Home redesign) |

Fix (IMPLEMENTED, `bc3899471`): `/jugar` and its aliases are offered regardless of MirAI (wardrobe commands still need
it); new palette command "Abrir Runly Games" (`games`) calls `setPlaying(true)`. Pure deterministic path, no query to
any model. Labs/Preview rules unchanged: the catalog still filters Bump through `visibleGames` + `serverAccessGames`.
Test added: games command without MirAI, wardrobe absent without MirAI.
Caveat: the catalog dialog is still titled "Juegos de MirAI" and shows the MirAI avatar; cosmetic, left alone.

## 3. Multimode architecture audit

Current layout: `apps/shared/games/bump/` (pure, runs on client and server), `apps/api/src/games/` (server),
`apps/desktop/src/games/bump/` (client).

| Area | Class | Where | Notes |
|---|---|---|---|
| Simulation step, RNG, hash | Common engine | `sim.js` | Already has `st.mode` and `config.frozen` hooks (F03) |
| Physics, collisions | Common | `physics.js`, `constants.js` | One table for all characters |
| Players, input, controls, Bump, Brace | Common | `sim.js`, `input.js`, `controls.js` | Cosmetic-only characters |
| Arena geometry, tile states | Common (parametrized) | `arena.js`, `arenas.js` | Hex radius options; one arena id |
| Sudden death | LBS-flavoured, lives in `sim.js` | `SUDDEN`, `st.sudden` | Should become a mode/arena rule |
| Bots | Common brain, LBS goals | `bots/brain.js`, `levels.js` | Targets "push someone off"; needs a goal hook |
| Rules: rounds, win, standings, forfeit | **LBS only** | `modes/last-bump-standing.js` | Already isolated as a module with `MODE_ID` |
| Snapshot, wire codec, deltas | Common | `snapshot.js`, `net/codec.js`, `net/sync.js` | `sync.js` imports LBS `stepMatch` directly |
| Protocol messages | Common + LBS knobs | `net/protocol.js` | `bots` message has `rounds`; characters list fixed |
| Server session, tick loop, events | Common loop, LBS calls | `games/bump/session.js` | Imports `createMatch/stepMatch/forfeit/standings` by name |
| Room, lobby, invites, reconnection | Common | `games/bump/room.js`, `core/*` | Config `{bots, level, rounds}` is LBS-shaped |
| Results, stats, ranking | Common store, LBS columns | `stats.js`, `game_match_result` | Has `mode` column already |
| Camera, renderer, VFX | Common | `render/*` | Draws tiles, crystal, players; no objective entities |
| Audio engine, mix, music director | Common | `audio.js`, `musicDirector.js` | Event-name driven; sfx map is LBS-named |
| HUD, results, setup, lobby UI | LBS only | `hud/*`, `online/*` | Round pips, standing count, rounds-to-win |
| Persistence of preferences | Common | `gameStore` | Per game id |

Verdict: no rewrite. The sim and net layers are deterministic and reusable; the coupling is a handful of direct imports
of LBS functions (`sync.js`, `session.js`, `match.js`) and LBS-shaped room config and HUD.

Minimum changes for another mode (PROPOSAL):
1. A mode registry: `session.js`, `sync.js`, `match.js` call `mode.create/step/forfeit/standings` through a registry
   lookup by `st.mode.id`, not by import. LBS registers itself unchanged.
2. Room config becomes `{ modeId, modeConfig }`; today's `{bots, level, rounds}` is the LBS `modeConfig`. Keep the
   existing `bots` message as an alias for LBS.
3. HUD, results and setup become per-mode components resolved from the same registry (client side only).

## 4. Mode contract (PROPOSAL)

One module per mode in `apps/shared/games/bump/modes/<id>.js`, default-exporting a plain object. Shared and
client-only parts are separated so the server never imports UI.

```js
// shared (server + client): rules, no DOM
export default {
  id: "last-bump-standing",          // stable id, stored in game_match_result.mode
  version: 1,
  availability: "playable",          // inventory | design | labs | playable (gates the selector)
  players: { min: 1, max: 8, solo: true, multiplayer: true, bots: true },
  teams: { supported: false },       // or { count, sizes }
  arenas: ["crystal-islands"],       // ids from the arena registry
  config: { schema, defaults },      // zod-like schema validated server side; the only thing a client may choose
  create(opts) -> st,                // builds st.mode (plain data, JSON-safe)
  step(st),                          // one tick; may push events
  forfeit(st, slot),
  standings(st) -> table,            // result shape below
  botGoals?(st, slot),               // hook for the shared bot brain
  events: ["roundStart", "matchEnd"],// declared event types, for audio/VFX mapping and docs
}
// client only: HUD, results view, setup view, music cues, extra assets
export const ui = { Hud, Results, Setup, music: { menu, match }, assets: [] }
```

Result shape (common to all modes): `{ modeId, outcome: "win"|"loss"|"draw", winnerSlot|null, teamWins?, standings[],
objective?: {...}, durationTicks }`. Win and lose conditions live inside each mode's `step`, never in shared code,
which removes the scattered conditionals. Convention: plain data + pure functions + seeded RNG, as today.

## 5. Protocol compatibility (PROPOSAL, nothing changed)

- Snapshot v2 already carries `mode` (opaque object). Mode id goes in `mode.id`, mode state in `mode.*`. Fully
  compatible: LBS keeps working with no change.
- Additive fields, all optional, no version bump needed while old clients are not used against new modes:
  `teams`, `entities` (objectives, crystals, balls), `mode.objective`, cooperative events inside the existing event list.
- `toWire/diff` operate on the snapshot generically; new arrays need an entry in the codec's keyed-diff list. That is the
  only real work, plus tests that LBS wire output is byte-identical.
- Version rule: bump `SNAPSHOT_VERSION` to 3 and `PROTOCOL` only when a field changes meaning or a client without
  support must be refused. The auth message already checks `p === PROTOCOL`, so refusal is built in. `restore` already
  accepts v1 and v2.
- The `room` start message should carry `modeId`; clients that do not know it show "update required" instead of an
  empty screen.
- Not needed yet: do not change before the GDD defines entities.

## 6. Arena registry (PROPOSAL)

Today `arenas.js` holds geometry data for one arena and `catalog.js` `ARENA_ART` holds art; `arena.js` already builds
tiles from `radius`. The split already exists in spirit. Proposed shape:

- Physical (shared): `id`, `version`, `shape` (tile builder), `radiusOptions`, `spawnPoints`, `obstacles[]`,
  `safeZones[]`, `hazards[]`, `collapse` (rule id + params), `modes: []` (compatibility).
- Visual (client): per-arena `ARENA_ART` entry, loaded lazily by arena id only when a match uses it (already how the
  atlas is fetched), so unused worlds never load at Bump start.
- Environmental events: declared as data (`{at, type, params}`) and executed by the sim, so they stay deterministic.
- Crystal Islands stays as is; it becomes the first registry entry with its current values. A test pins its snapshot
  hash for a fixed seed before and after the refactor.
- Variants are `radiusOptions`/params on one arena, not copies of an atlas.

## 7. Mode selection UX (PROPOSAL)

Menu keeps "Jugar solo" and "Jugar con compañeros". After choosing, a mode step lists only modes whose
`availability` is `playable` (today: only LBS, so the step is skipped and the flow is identical to now). Modes in
`inventory`/`design` never render. Sections when more exist: Competitivos / Cooperativos; cooperative modes show
"con compañeros" first. Each mode's setup screen comes from its `ui.Setup`. No UI built.

Internal inventory (declared, not selectable): Survival Together, Bump Ball, Crystal Rescue.

## 8. Statistics and progression (PROPOSAL)

Today: `game_match_result` has `game`, `mode`, `participants`, `standings`, `rounds`, `winner_user_id`, hashes; stats and
ranking are computed per company in SQL from it, ranked only for matches with 2+ humans, only opted-in active members,
bots excluded. Company separation, opt-in and privacy are all in query/preference, and must stay.

To support later (all fit the existing JSON columns, no migration now):
- Individual vs cooperative wins: `standings` and `participants` entries gain `team` and `outcome`; `winner_user_id`
  stays for competitive modes and is null for cooperative ones.
- Survival time: `durationTicks` inside `standings`/a new `summary` JSON.
- Records per mode, difficulty and arena: queries filter on `mode`, plus `difficulty` and `arenaId` stored in a summary
  object. If records need indexed lookups, one additive migration later (not now).
- Shared objectives and achievements: `summary.objective` and a separate achievements table when designed.
- `personRows` currently assumes LBS fields (`winner`, `wins`). Needs a per-mode extractor; the common reader stays.

## 9. Reusable components and assets

| Reusable now | Needs extension |
|---|---|
| Five Bumpies (cosmetic), Crystal Islands, brand, Cover & Menu, Premium UI, three universal VFX, 14 SFX, 3 loops | Renderer: objective/ball/crystal-pickup entities and team colors; per-arena lazy load |
| Audio engine is event-name driven; mix and limiter are generic | New event names need new SFX mapping (data table), plus possible new cues (rescue, goal, wave) |
| Camera framing is generic | HUD kinds (team bar, objective meter, timer) |

No art, audio or sound created or modified. The 93 certified files are untouched.

## 10. Survival Together readiness (PROPOSAL, no rules fixed)

Engine mechanisms that already help: frozen terrain flag, scheduled collapse (`autoCollapseTicks`), respawn (`config.respawn`),
sudden-death multiplier, seeded RNG for waves, bots through the same `setInput` door, deterministic hash for verification.

Missing, to be specified by the F07 GDD: team and shared objective state, hazard/wave scheduler as data, help
actions (revive, pull, carry) which need new input buttons and physics interactions, cooperative bot goals,
team results and a no-ranking-by-default rule, mode-specific HUD. Risks: bots built for "push others off" mislead in a
cooperative mode; `INPUT.MASK` has two buttons only; lobby assumes rounds; ranking logic assumes a human winner.
Decisions deliberately not taken: duration, rescues, difficulty, elimination, victory.

## 11. Future art and sound needs (inventory only)

Cooperative cues (rescue, objective progress, wave warning, team win/lose), team markers, hazard VFX, objective
props, possibly a music layer for calm vs peril. Ball and crystal-rescue props for the other modes. Nothing generated.

## 12. 403 noise from members without chat/notification permissions

Confirmed origin, not fixed. The client queries are enabled by `Boolean(session.access_token)` only:
`FloatingChatHub` (`/chat/conversations`, 120 s), `useExternalInbox` (`/chat/external/inbox`, 120 s),
`NotificationBell` (`/notifications/summary`), and the MirAI status probe. The API gates them with
`chat.conversations.read`, `chat.mirai.use` and the notifications permission, so a member created without a role
gets a 403 each time. Effect: console noise and wasted requests, no user-visible failure.
Proposed fix (scope: shell only, ~4 files): enable each query only when `userProfile.permissions` (or the
runtime-modules list already in the shell) grants the permission, using the same check the sidebar uses; keep real
errors visible, no generic 403 filter. Regression risk is on admins and role-less bootstrap states, so it needs a test
with an admin, a role-less member and a member with chat only. Not done here: shared shell subsystem, out of Bump scope.

## 13. Tests

| Check | Result |
|---|---|
| `miraiCommands`, `paletteCommands`, `universal*`, `commandPalette` node tests | 60/60 pass |
| ESLint on the three changed source files | clean |
| Bump sim determinism, bots, online, audio, Orbit, jumps, build | Not rerun: no Bump, shared sim, server, audio or build files changed in this phase. The frozen candidate results in `RUNLY_BUMP_F06FRC.md` remain valid for `75a0a24ca` only |

Skipped on purpose: full `pnpm build:web` and browser E2E (the change is two pure functions and one palette entry; a
browser check of the palette command is left to the next UI session). The `/jugar` fix was not exercised in a real browser.

## 14. Commits

- `bc3899471` fix(games): Runly Games opens without MirAI (after the candidate).
- This report and the START-PHYSICAL-TESTS appendix.
