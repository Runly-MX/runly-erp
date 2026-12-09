# Runly Bump: F01 technical discovery and foundation

Date: 2026-12-08. Status: **F01 report, awaiting architecture approval**. No engine code, no assets imported into the
app, nothing published or deployed. Section 11 extends this report to the **Founder E09 RC1** runtime (Crystal Islands
arena, Arena Lab, arena contract), which replaces the starter rc1 as the official runtime candidate; sections 1-10
still apply unless section 11 says otherwise.

Runly Bump is the third Runly Games title (after Saltos and MirAI Orbit): a 2.5D "Jelly Liquid" party brawler, short
matches, solo with bots and real-time multiplayer up to 8. First mode: Last Bump Standing.

Legend used below: **EXISTS** (in the repo today), **REUSE** (usable as is or with a small change), **BUILD** (new).

---

## 1. Verdict

- The five starter characters are **structurally sound and usable for F02** (0 structural defects across 10 manifests,
  all checksums valid, the lab runs at 60 fps in Chromium with no console errors).
- They are **not visually certified**: 9 visual/contract defects were found (section 3.4). None blocks F02 (practice arena);
  D1-D4 must be fixed or worked around in the renderer before any multiplayer playtest.
- The Runly Games shell (lazy host, catalog, fixed step, frame stats, per-company store, lifecycle rules) is reusable as
  is. Bump adds two things the other games never needed: **a shared simulation that also runs on a server**, and a
  **real-time game transport**, which does not exist in Runly today (section 5).

---

## 2. Repository audit

### 2.1 Runly Games today

| Piece | Path | State | For Bump |
|---|---|---|---|
| Catalog (metadata + record reader) | `apps/desktop/src/games/catalog.js` | EXISTS | REUSE: one entry `bump` |
| Host, `lazy()` per game, `/jugar`, five taps on MirAI | `apps/desktop/src/components/MiraiGameHost.jsx` | EXISTS | REUSE: one `lazy()` line |
| Catalog dialog (cover imported only there) | `apps/desktop/src/games/GamesCatalog.jsx` | EXISTS | REUSE: one cover |
| Fixed-timestep accumulator (capped long frames) | `games/shared/fixedStep.js` | EXISTS | REUSE (client loop) |
| Frame stats, p95, quality tiers `ultra>high>balanced>low` | `games/shared/frameStats.js` | EXISTS | REUSE |
| Per game/company/person local store (unsigned) | `games/shared/gameStore.js` | EXISTS | REUSE for prefs/practice best only |
| Image cache with explicit release, `?no-inline` glob | `games/orbit/assets.js` | EXISTS (Orbit-local) | REUSE pattern; promote to `games/shared/` when Bump needs it |
| Audio (off by default, Ogg + MP3, pause on background) | `games/orbit/audio.js` | EXISTS (Orbit-local) | REUSE pattern |
| Rules document (lazy, pure rules, lifecycle, input, a11y, no blur, tiers, raster cost) | `docs/games/RUNLY_GAMES.md` | EXISTS | Binding for Bump |
| Verification pattern (private API + `vite preview`, Home loads no game file, mobile WebKit/Chromium) | `scripts/verify-mirai-orbit*.mjs` | EXISTS | REUSE as template |
| Release state | `docs/games/RELEASE_HANDOFF.md` | Games V1 closed; joint release owned by another session | Bump must not touch Orbit/Saltos files beyond the catalog/host lines |

Orbit's shape is the reference: `engine.js` (pure rules, seeded xorshift RNG, `DT = 1/120`, plain-data state, `events`
drained by the view), `render.js` (Canvas 2D, pre-scaled sprite cache), `OrbitGame.jsx` (dialog, loop, input, lifecycle),
tests next to the engine. Bump follows the same split, plus a network layer.

What Orbit/Saltos do **not** have and Bump needs: entities other than the player, collisions between bodies, bots,
match/round lifecycle, game modes, multiplayer, a character catalog with per-character atlases, depth-sorted 2.5D drawing.

### 2.2 Realtime and identity infrastructure

| Capability | Where | State | Fit for Bump |
|---|---|---|---|
| Supabase Realtime **private** channels, authorization by SQL functions, revision-based revocation | `realtime-access-service.js`, `lib/authorizedRealtime.js`, migrations `*_realtime_authorization` | EXISTS | REUSE for **lobby, presence and invitations only** |
| Server → user/company events (`user:<id>:events`, `company:<id>:events`) | `services/realtime-broadcaster.js` | EXISTS | REUSE to deliver invitations and "room closed" |
| Client writes through Hono relay `POST /realtime/broadcast` | `index.js` `/realtime/*` | EXISTS | **Not suitable for gameplay**: one HTTP request + DB authorization per message (~84 ms per query to the remote dev DB) |
| LiveKit rooms, tokens, moderation (calls) | `routes/calls/*` | EXISTS, optional per instance | Not recommended: a server-authoritative sim would need a server participant (`@livekit/rtc-node`, native addon, not installed) and LiveKit is not present on every instance |
| Call invitation flow (invite, ring, accept, guest links) | `routes/calls/call-invite-service.js` | EXISTS | REUSE as the UX/permission model for game invitations, not the code path |
| SSE (`hono/streaming`) | `home-conversations-routes.js` | EXISTS | Server→client only; not enough for 30 Hz input |
| WebSocket server in the API | none (`@hono/node-server` 1.19, no `@hono/node-ws`; `ws@8.23.0` only as a transitive dependency) | **MISSING** | BUILD |
| WebSocket upgrade through the web image nginx | `infra/nginx/spa.conf` has no `Upgrade` handling | **MISSING** | BUILD + verify the instance proxy chain |
| Membership/active-member checks in SQL | `public.runly_member_active(company, user)` | EXISTS | REUSE for room access |
| Cross-app pure code shared by API and desktop | `apps/shared/studio/*` imported by both | EXISTS (pattern) | REUSE: `apps/shared/games/bump/` |

Conclusion: identity, company isolation, presence and invitations are covered by existing pieces. **The authoritative
match transport is the one real piece of new infrastructure.**

---

## 3. Asset validation

### 3.1 Packages received

| Package | Files | Size | Checksums | Role |
|---|---|---|---|---|
| `runly-bump-starter-runtime-rc1.zip` | 31 + `checksums.sha256` | 4.5 MB | 31/31 OK | **Official runtime source** |
| `runly-bump-family-five-rc1.zip` | 1181 (666 PNG, 459 WebP) | 151 MB | both manifests OK | Archival art source; never served |
| `runly-bump-expansion-art-vault.zip` | 19 (Aqua/Peach/Pearl concept sheets, references) | 23 MB | OK | Reference only; never served |

The 25 runtime character files of the starter pack are byte-identical to the family pack's. The older Splash-only zips in
the same folder (`prelim-v0.1`, `animationlab-v0.2`, `lab-v0.3`, `v1.0-rc1`) are superseded and were not used.

Runtime content per character: 2 WebP atlases (128 and 256), 2 manifests, 1 `bumpy-contract.json`. Each manifest:
17 regions (8 directions, 3 poses, 6 effects), 14 clips (`idle walk run bump_charge bump_dash brace light_hit heavy_hit
stunned falling rescue respawn victory defeat`), procedural keyframes (`sx, sy, dy, rotation, opacity, fxOpacity`) shared
by all five characters. Contract: `physics.diameterWorldUnits = 1`, `cosmeticOnly: true`, animation is visual only.

### 3.2 Structural validation (executed)

A validator read all 10 manifests against the catalog, the contracts and the decoded atlas headers. Checked: atlas
dimensions and byte size vs catalog, manifest quality, region rectangles inside the atlas, `trim` size equal to `rect`
size, `sourceSize` equal to quality, region prefixes, all 8 directions present and in contract order, all 14 clips
present, frame durations summing to the clip duration, every referenced region existing, direction pivots consistent.

**Result: 0 issues.**

### 3.3 Family Animation Lab (executed in headless Chromium, Playwright 1.63)

- `family-lab.html` (self-contained, manifests inlined) loads 5/5 atlases at 256 and 10/10 with both qualities, ~60 fps
  with 8 characters running, no console errors, no failed requests.
- Captured: idle, walk (8 characters, 128), run, bump_dash, brace, rescue, victory, defeat, heavy_hit.
- Not executed: real Safari/iOS, Android, physical devices, software-raster throttling.

### 3.4 Findings

| # | Severity | Finding | Evidence | Proposed handling |
|---|---|---|---|---|
| D1 | High (gameplay readability) | All 6 effect regions use the **body pivot** (feet line, y≈0.88). Ground rings (`fx_shield_ring_horizontal`, `fx_respawn_circle_glow`) are therefore drawn above the feet instead of centred on the ground contact. | Contact sheets; lab `brace` capture: the shield is hidden behind the body | Renderer-side anchor table per effect slot (`ground-centre` / `body-centre` / `trail-back`) in the Bump character catalog; ask art for corrected pivots in RC2 |
| D2 | High | No layer metadata per effect. The contract declares `ground effect → body → foreground effect`, but the manifest does not say which effect is which; the lab draws every effect behind the body, so the **rescue bubble does not enclose the character**. | Lab `rescue` capture | Same anchor table also carries the layer (`rescue` bubble and `light_hit` splash = foreground) |
| D3 | High | **Effect semantics differ per character** for the same slot: Splash/Berry shield = flat ring, Mint = ground ripple, Grape = hexagonal dome, Sunny = vertical front-facing ring. Brace must read the same for every player in a competitive game. | Contact sheets | Accept as character flavour only if each reads clearly as "brace"; otherwise a shared gameplay indicator (outline/ground ring drawn by the renderer) on top of the cosmetic effect. Owner decision P5 |
| D4 | Medium | **Undocumented mirror**: Berry's `front_left` is an exact flip of `front_right` (pixel difference 0.0%), like Grape and Sunny (0.2%, documented as provisional). Berry's wink therefore swaps eye between the two diagonals. | Mirror measurement | Art fix in RC2, or accept; document |
| D5 | Medium | **Colour contamination in `expr_flattened_sad`**: Berry (pink) and Mint (green) lie on a **blue** puddle inherited from Splash. | Contact sheets, lab `defeat` capture | Art fix in RC2 |
| D6 | Low | **Double splash on victory**: Berry, Grape and Sunny `pose_cheer_big` already include a baked splash/burst; the `victory` clip adds `fx_splash_center_small` on top. Sunny's cheer pose also floats above the pivot. | Lab `victory` capture | Per-character flag to skip the clip effect when the pose has one baked in |
| D7 | Low | **Style drift in Berry `pose_dizzy_stars`**: matte, flattened, no legs; reads as a different render than the rest of Berry. | Contact sheet | Art review |
| D8 | Low | Splash@128 pivot y = 0.8809 while its feet end at 0.8906: feet sink ~1.2 px below the ground line at 128. Others match exactly. | Validator | Ignore at 128 or correct in RC2 |
| D9 | Info (integration) | Manifest `atlas` field (`character-v1/<id>-128.webp`) is not resolvable relative to the manifest file; only `character-catalog.json` has usable paths. Splash is nested one level deeper (`splash/runly-bump-splash-v1.0/character-v1`). Region `source` fields point to PNGs that are not shipped. | Validator, lab script rewrites paths | Bump's own catalog stores paths; never trust `atlas`/`source` from manifests at runtime |
| D10 | Info | Visible body width differs (Sunny 0.75 of the canvas vs 0.67-0.69 for the rest) while the collision diameter is the same. Acceptable, but Sunny will look slightly larger at contact. | Validator | Collision ring drawn under each body makes the real hitbox readable |

Directions: the 8 views map correctly (left faces left, right faces right, back views show no face) for all five. The
back diagonals of Berry are hard to tell apart (`back_left` vs `back_right` differ only 12.7%); at gameplay sizes this
is acceptable.

Keyframes are shared Splash keyframes for every character (by design in RC1): all characters animate identically.

### 3.5 Measured weights

| Quality | Download (5 chars) | Decoded RGBA (5 chars) | Per character decoded |
|---|---|---|---|
| 128 | 0.95 MB | 3.3 MiB | 0.5-0.7 MiB |
| 256 | 3.0 MB | 12.7 MiB | 1.9-2.9 MiB |

A match loads only the characters on the field and one quality: at most 5 atlases even with 8 players (repeats share).

---

## 4. Proposed architecture

### 4.1 Layers

```
apps/shared/games/bump/          pure, no DOM, no clock, no I/O; imported by desktop and API (pattern of apps/shared/studio)
  constants.js                   world units, tick, speeds, cooldowns (one table, identical for every character)
  physics.js                     circles on a plane + height for falling; integration, collisions, ring-out
  sim.js                         create(seed, config) / step(state, inputs) / events; seeded RNG
  modes/last-bump-standing.js    mode = { setup, onEvent, isOver, ranking } over the same sim
  modes/…                        survival-together, bump-ball, crystal-rescue (later)
  bots.js                        bots produce the same input frames a person does (no extra powers)
  arenas.js                      arena data validator (shape, edges, spawn points, hazards)
  protocol.js                    message schemas, size limits, input clamping, snapshot encode/decode
apps/desktop/src/games/bump/
  BumpGame.jsx                   dialog, menus, lifecycle, input, a11y (rules of RUNLY_GAMES.md)
  render/                        Canvas 2D 2.5D renderer: projection, depth sort, sprite cache, effects, HUD
  characters/catalog.js          Bump character catalog (section 4.4)
  net/client.js                  connection, prediction of own player, interpolation of others, reconnect
apps/api/src/games/bump/         room service + authoritative match loop (section 5)
```

The same `sim.js` runs offline (solo with bots, practice) and on the server (authoritative). The client never decides a
match result in multiplayer.

### 4.2 Simulation and physics

- Top-down plane `(x, z)` in world units, plus `y` height only for jumps/falls. Every character is a circle of diameter
  1 (`bumpy-contract.json`), same mass, same speed, same Bump and Brace. Character choice is cosmetic only.
- Fixed step 1/60 s (server and client). Orbit uses 1/120 for timing precision on a single player; 60 Hz halves server
  cost per room and is enough for collision at these speeds (max displacement per tick < 0.25 diameter, checked by test).
- Actions: move (analog vector, clamped to length 1), **Bump** (charge 80 ms, dash 180 ms, cooldown), **Brace**
  (650 ms, reduces knockback received, cooldown, cannot Bump while bracing). Timings start from the clip durations and
  are tuned in F03.
- Collisions: circle-circle with impulse along the normal; knockback scales with relative speed and dash state; brace
  divides it. Arena edges: polygon; a centre outside the polygon starts `falling` → eliminated or respawn per mode.
- Determinism: seeded RNG, no `Math.random`/time in the sim; tests replay an input log and compare state hashes. This
  makes server results reproducible and bots testable; lockstep is not required because the server is authoritative.

### 4.3 Rendering (2.5D)

- **Canvas 2D, no engine.** Measured: the lab draws 8 animated characters at 60 fps in Chromium. Orbit's documented
  cost model (pre-scaled sprites, whole-pixel copies, no blur over the canvas) applies. A WebGL renderer (e.g. PixiJS)
  is only justified if F03 measurements on a mid-range phone miss the budget in section 6; the renderer is isolated
  behind one interface so swapping it does not touch the sim.
- Fixed camera, slight top-down tilt: world `(x, z)` → screen with a vertical scale (~0.6) and depth sort by `z`.
  Contact shadow and a collision ring under each body (the readable hitbox).
- Animation state is derived from sim state (moving speed → idle/walk/run, actions, hits, falling, result), never the
  reverse. Direction = movement or facing angle quantised to 8 sectors using the contract order.
- Per-frame squash/stretch from manifest keyframes over a sprite pre-scaled once per display size; effects drawn with
  the anchor/layer table (D1, D2).
- Repeated characters: player identity is never colour alone. Each player has a number badge and name tag and a
  team/slot outline style (pattern + colour). Required by the owner's constraints and for colour-blind players.
- Reduced motion: no shake, no flashes, trails and burst effects off; gameplay identical.

### 4.4 Catalogs (manifest-based, extensible)

`characters/catalog.js` (Bump's own, generated from the starter `character-catalog.json` by a script, checked by a test):

```
{ id, name, status: "available" | "reserved", order,
  qualities: { 128: { atlas, manifest }, 256: { … } },
  effectAnchors: { shield: { anchor: "ground-centre", layer: "ground" }, rescue: { anchor: "body-centre", layer: "front" }, … },
  victoryBakedEffect: true|false }
```

- Adding Aqua, Peach, Pearl or MirAI = drop the runtime files + one catalog entry with `status: "available"`. No
  gameplay change: the sim does not import the catalog at all.
- A validation test (the F01 validator, ported to `node --test`) runs on every catalog entry: regions, clips, bounds,
  durations, directions.
- Arenas: same idea, `arenas/<id>.json` with polygon, spawn points (8), hazards, theme art references. F02 uses one
  placeholder geometric arena, explicitly marked as placeholder.

### 4.5 Asset placement and loading

- Only the starter runtime files go into the repo: `apps/desktop/src/assets/games/bump/characters/<id>/` (≈4 MB, both
  qualities). Family pack and art vault stay out of Git and out of the bundle (archive storage owned by the owner).
- Loaded through `import.meta.glob(…, { query: "?no-inline" })` inside the lazy Bump chunk: hashed URLs, nothing at
  Runly or Home startup (verified the same way as Orbit: Home must make zero Bump requests).
- One quality per session (128 on phones / low tier, 256 otherwise), only the characters on the field, cache keyed by
  `characterId@quality`, released on close.

---

## 5. Multiplayer

### 5.1 Transport decision (recommended, pending approval: P1)

A WebSocket endpoint served by Runly itself, running an authoritative match loop per room.

| Option | Verdict |
|---|---|
| Supabase broadcast + Hono relay | Rejected for gameplay: client-to-client, one HTTP + DB authorization per message, no server authority. Kept for lobby/presence/invitations |
| LiveKit data channels | Rejected: needs a server participant (native addon), LiveKit is optional per instance |
| **`ws` on the API's existing Node HTTP server**, path `/games/bump/ws` | **Recommended for F04 pilot.** No new container, reuses auth and Prisma; room loop isolated in its own module |
| Separate `games` process/container | Upgrade path if F05 measurements show API event-loop jitter affecting ticks or the reverse |

`ws` must be declared as a direct dependency of `apps/api` (already in the lockfile transitively). The web nginx and each
instance's reverse proxy must forward `Upgrade`/`Connection` for that path: not configured today (risk R3).

### 5.2 Rooms, invitations and authority

- **Room** (in memory on the API process, with a DB row only for audit/results): `id (uuidv7)`, `companyId`, `hostId`,
  `mode`, `arenaId`, `maxPlayers ≤ 8`, `bots`, `status lobby|playing|ended`, `expiresAt`. A room never mixes companies.
- **Create/join** over REST (`POST /games/bump/rooms`, `POST /games/bump/rooms/:id/join`) with the normal auth
  middleware, active membership check and a new permission (P4). Join returns a **short-lived signed ticket** (room id,
  user id, company id, slot, expiry ~60 s); the WebSocket accepts only a valid ticket (no bearer token in the URL).
- **Invitations**: `user:<id>:events` through the existing broadcaster; the recipient must be an active member of the
  same company. Invite link inside Runly only; no public/guest players in v1 (P3).
- **Authority**: clients send input frames only (`seq`, move vector, buttons), at most 30/s, size-bounded, clamped
  (vector length ≤ 1, unknown buttons dropped, out-of-order discarded). The server steps the sim at 60 Hz and sends
  snapshots at 20 Hz (positions, velocities, action states, last processed input `seq`). Clients predict only their own
  movement and reconcile; others are interpolated ~100 ms behind.
- **Reconnect**: a dropped player's slot is held 20 s (bot-free idle body, configurable); rejoin with a new ticket for the
  same slot gets a full snapshot. After the grace period the player is eliminated (Last Bump Standing) or replaced by a
  bot (cooperative modes, P6).
- **Lifecycle**: lobby expiry 10 min, match hard cap, room destroyed on end or when empty; server restart ends rooms
  (no persistence of live state in v1). Host leaving in lobby promotes the next player.
- **Results**: computed only by the server from its own sim, written once with the input log hash and seed, so a
  result can be replayed for audit. Local `gameStore` keeps solo/practice personal bests only, as today.

### 5.3 Company isolation and security

- Room access = company from the ticket = company of the room = active membership (`runly_member_active`), checked at
  ticket issue and re-checked at reconnect. Removing a member closes their socket (revision listener or periodic check).
- Rate limits per socket (messages/s, bytes/s), per user (rooms created), max rooms per company; oversized or malformed
  frames close the socket. No arbitrary relay between clients (chat in rooms is out of scope).
- Bots and simulation run on the server in multiplayer; no AI services, no paid dependencies.

---

## 6. Performance and memory budgets

| Item | Desktop | Mobile (mid-range) |
|---|---|---|
| Frame time p95 | ≤ 16.7 ms (60 fps) | ≤ 22 ms (shared `frameStats` default budget), then degrade tier |
| Atlas quality | 256 | 128 (auto on `low`/`balanced` tier or small viewport) |
| Decoded atlases | ≤ 13 MiB (5 × 256) | ≤ 3.5 MiB (5 × 128) |
| Pre-scaled sprite cache | ≤ 24 MiB, bounded LRU | ≤ 8 MiB |
| Total Bump heap growth during a match | ≤ 64 MiB | ≤ 32 MiB |
| Bump download before first match | ≤ 3.5 MB (art) + JS chunk ≤ 120 KB gzip | ≤ 1.2 MB + same chunk |
| Bytes loaded at Runly/Home startup | **0** | **0** |
| Network per player | ≤ 3 KB/s up, ≤ 8 KB/s down (JSON first; binary only if measured over) | same |
| Server cost per room | < 0.2 ms per tick (60 Hz, 8 bodies) | — |
| After close | no rAF, no listeners, images released, heap back near baseline (Orbit's check) | same |

---

## 7. Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | RC1 art defects (D1-D7) reach players | Renderer anchor/layer table now; RC2 art fixes before multiplayer playtests; art certification gate in F06 |
| R2 | Canvas 2D squash/rotate per frame is expensive on software raster phones | Pre-scale per size; budget gate in F03 on a real mid-range phone; renderer interface allows a WebGL backend |
| R3 | WebSocket upgrade not supported by the web nginx or an instance's proxy | F04 includes nginx `Upgrade` config + a per-instance check; long-poll fallback is not planned |
| R4 | Game loop inside the API process suffers jitter from heavy requests | Measure tick drift in F05 under load; move to a separate process if p99 drift > 5 ms |
| R5 | Mobile latency makes Bump collisions feel unfair | Server authority, own-player prediction, generous collision feedback; tuning in F05 with simulated 150 ms/2% loss |
| R6 | Stability of Saltos, Orbit, Home, MirAI | Bump touches only one catalog line and one `lazy()` line; Orbit/Saltos verification scripts rerun at each gate |
| R7 | Shared keyframes make all five characters animate identically | Acceptable for v1; per-character keyframes are an art-pipeline item |
| R8 | Server restart drops live matches | Documented v1 limitation; rooms short-lived; results only written at the end |

---

## 8. Decisions pending for the owner

| # | Decision | Recommendation |
|---|---|---|
| P1 | Transport and host process | `ws` in the API process for the pilot; separate process if F05 measurements require |
| P2 | RC2 art request (D1-D7) now, or renderer workarounds only | Request RC2 for D4, D5, D6, D7 and corrected effect pivots; renderer workaround for D1-D3 meanwhile |
| P3 | Players outside the company (guests, cross-company) | Not in v1 |
| P4 | Permission model | Bump available to every active member like the other games; a company-level switch to disable multiplayer |
| P5 | Brace readability (D3) | Shared renderer brace indicator on top of each character's cosmetic effect |
| P6 | Disconnected player in cooperative modes | Bot takes over after the grace period |
| P7 | Do multiplayer results feed any ranking/leaderboard | Not in v1; store server results for history only |
| P8 | Where the archival packs (151 MB + 23 MB) live | Outside Git; owner's archive storage |

---

## 9. Roadmap

Each phase ends with its own verification evidence; none publishes or deploys without authorization.

| Phase | Scope | Exit criteria |
|---|---|---|
| **F02 Offline foundation** | `apps/shared/games/bump/` sim + physics + constants; Bump character catalog from the starter pack (assets into the repo, ≈4 MB); catalog validator as `node --test`; Canvas 2D 2.5D renderer with anchor/layer table; placeholder geometric arena (marked); keyboard + touch (virtual stick + 2 buttons, 44 px); practice arena: move, Bump, Brace, collisions, fall, respawn; catalog + host entry; lifecycle per `RUNLY_GAMES.md` | Sim determinism test (input log → same hash); collision tests (no tunnelling at max speed, equal knockback for every character); Home makes 0 Bump requests; 8 bodies at 60 fps desktop Chromium; close leaves no rAF/listeners; Orbit and Saltos scripts still pass |
| **F03 Last Bump Standing + bots** | Mode module, round/match lifecycle, results screen; bots (3 difficulty levels, same inputs as people); 1-8 participants, repeated characters with number/name identity; reduced motion; audio | Bot-only matches always end; fairness test (characters swapped → same outcome distribution); mobile WebKit/Chromium emulation 12-case script; budgets of section 6 measured; physical phone check |
| **F04 Rooms and transport** | REST rooms + tickets, `ws` endpoint, authoritative loop, snapshots/interpolation, prediction, reconnect, expiry, company isolation, rate limits, nginx `Upgrade` | Two real browsers in one match; cross-company join denied; forged/expired ticket denied; malformed/oversized frames close the socket; reconnect within grace keeps the slot |
| **F05 Network certification** | Adverse network (latency, loss, jitter), 8 real clients, server tick drift under API load, results with replay hash | p95 input-to-display within target at 150 ms RTT; no desync; tick drift p99 < 5 ms or move to separate process |
| **F06 More modes and art** | Survival Together, then Bump Ball and Crystal Rescue; production arena art/UI/audio; RC2 character art | Each mode with its own tests; art certification checklist signed |
| **F07 Integration and release prep** | Accessibility, security review, mobile/browser certification, rollout and rollback plan | Owner authorization before any publication |

F02 must start with a spec in `docs/superpowers/specs/` and a plan in `docs/superpowers/plans/` (repo policy) derived
from this report once the decisions above are settled.

---

## 10. Evidence and reproduction

Executed on 2026-12-08 on the development machine, outside the repository (packages extracted to an isolated temporary
folder; scripts kept apart from the extracted files):

- `sha256sum -c` on the three packages: all OK.
- Structural validator over 10 manifests: 0 issues (dimensions, bytes, bounds, trims, directions, clips, durations, refs).
- Labelled contact sheets of the 17 regions per character at 256, with pivot lines: source of D1, D3, D5, D6, D7.
- Mirror measurement (normalised pixel difference, 64 × 64): Berry `front_left` = flip(`front_right`) 0.0%, Grape 0.2%,
  Sunny 0.2%; Splash and Mint are distinct drawings (9-13%).
- Family Lab in headless Chromium (Playwright 1.63): 5/5 and 10/10 atlases, ~60 fps with 8 characters, no console errors.

Not executed: Safari/iOS, Android, physical devices, CPU-throttled software raster, any multiplayer test (nothing to
test yet). The validator and sheet scripts are regenerable and were not committed; the validator becomes a repo test in F02.

---

## 11. Founder Edition E09 RC1 addendum (2026-12-08)

### 11.1 Packages and repository state

| Package | SHA-256 (archive) | Role |
|---|---|---|
| `runly-bump-founder-runtime-e09-rc1.zip` (62 files, 7.6 MB extracted) | `f83f5274…c51a8b` | **Official runtime candidate** for F02 |
| `runly-bump-founder-master-e09-rc1.zip` (247 MB) | `d818efc0…1c5947` | Backup with `archive/` (characters, expansions, arena E07, runtime E08). Outside Git, never served |

- `main` equals `origin/main` (head `289612c91`); no commit since this report touched `apps/desktop/src/games`,
  `MiraiGameHost.jsx` or `docs/games`. Section 2 (Saltos, Orbit, catalog, host, realtime, auth, tenant isolation) was
  re-checked and is unchanged: still no WebSocket server, no `Upgrade` in the web nginx, catalog = `orbit` + `saltos`.
- The 25 character files of E09 are **byte-identical** to the starter rc1 already audited, so D1-D10 (section 3.4)
  still apply. Splash, Berry, Mint, Grape and Sunny are kept as delivered. Aqua, Peach, Pearl and MirAI are expansions
  and do not block this edition.

### 11.2 Package checks (executed)

| Check | Result |
|---|---|
| `sha256sum -c checksums.sha256` | 61/61 OK |
| `node tools/build-arena-data.cjs --check` | PASS (embedded data equals manifests) |
| `node tests/core.test.cjs` | 11/11 PASS (axial counts 19/37/61, neighbours, support, collapse rings, camera fit) |
| `node tests/lab.mock.test.cjs` | 11/11 PASS. **Mock canvas: proves no JS exception, not rendering** |
| `python tools/verify-assets.py` (Pillow 12.1) | PASS: 12 atlases, 244 regions, 140 clip/quality instances; output equals `validation-e09.json` |

The package's own `tests/browser_test.py` failed upstream on `file://` (`ERR_BLOCKED_BY_ADMINISTRATOR`); it was not
used. The labs were run instead from a local static server (`127.0.0.1`), which is how they are meant to be served.

### 11.3 Real-browser lab matrix (executed)

Playwright 1.63, headless, local machine. Profiles: desktop Chromium 1280x900, desktop Firefox 1280x900, Chromium
Pixel 7 portrait and landscape (touch, DPR 2.625), WebKit iPhone 13 portrait and landscape (touch, DPR 3). Covered on
each profile: load, radius 2/3/4, quality 128/256, 1/3/5/8 actors, 8 directions, pivot inspection, keyboard (arrows,
WASD, Space, E), synthetic window blur with a held key, Tab order, touch/mouse hold on the pad, tile tap to collapse and
hole tap to restore, ring collapse sequence, pause, resize/rotation, accessibility facts, page/console errors, failed
requests. Family Lab: load, 14 clips x 8 directions, quality 128/256, 1/3/5/8 characters, pivots, overflow, errors.
Reduced motion: emulated in Chromium.

**235 checks, 215 pass.** Triage of the 20 failures:

| Failure | Verdict |
|---|---|
| Actor drifts ~0.15 world units after releasing a pad button / key (all profiles) | **Not a defect**: friction coast, `vx` decays 1.9 → 0.01 in 400 ms. Harness threshold was wrong |
| Firefox Tab order misses the canvas | **Harness**: Tab after `blur()` resumes after the last focused element (the canvas). Order is otherwise complete |
| WebKit portrait hole tap, WebKit landscape E/pad/tap/collapse timings | **Harness timing, real cause below (L1)**: rerun with longer waits passes (warning → gone → stable → warning) |
| Chromium landscape tile tap does nothing | **Real (L3)**: the target tile is below the fold |
| Touch targets < 44 px (all profiles) | **Real (L2)** |

Real findings (lab code, not to be ported; they set F02 acceptance tests):

| # | Severity | Finding | Evidence |
|---|---|---|---|
| L1 | High for F02 design | Lab simulation time is **frame-coupled**: `dt = min(0.05, frame)`. Below 20 fps the game slows down (WebKit landscape at q256: **0.56x** real time). Collapse timers, cooldowns and bots slow with it; on a server/peer mix this would desync | Measured sim/wall 1.00 Chromium, 0.56 WebKit software raster |
| L2 | Medium (a11y) | Pad buttons 38x30-33 px, checkboxes 12-14 px, action buttons 36-41 px high: below 44 px | DOM measurement on every profile |
| L3 | Medium (mobile) | Landscape phone (851x393): the two-column layout stays (breakpoint 800 px), the arena extends below the fold and the stage shows an empty band under the touch controls | Landscape screenshots; canvas bottom 414 px vs viewport 360 px |
| L4 | **High (rules)** | With the central crystal active, the last remaining tile (radius 3 → 19 → 7 → 1) **cannot hold anyone**: crystal collision 0.65 + actor 0.275 exceeds the hex inradius 0.866. Collapse to the last ring ended 0/8 alive every time. Last Bump Standing would always end in a draw | Collapse sequence on all profiles; final screenshot |
| L5 | Low | 10 `<button>` without `type`; identity of repeated characters is a small text label only (`BOT n`, `TÚ · name`), no number badge/outline | DOM; 8-actor screenshot (two Berry, two Mint, two Splash) |
| L6 | Info | Arena atlas ships unused frames: 5 `collapse-square-*`, island bases, arch, pillar, clusters, reserved props. Lab correctly does not draw any square frame; they still cost bytes/memory when the atlas loads | `manifest-256.json` 37 frames; grep of lab code |

Working as intended on every profile: 19/37/61 tiles, both qualities swap live, 1/3/5/8 actors spawn outside the
crystal, all 8 directions shown by bots, collapse warning colour retained while breaking, falling actors behind the
terrain, single actor spawns outside the crystal, pause freezes the clock, rotation resizes the backing store with
DPR cap (2 at 256, 1.25 at 128), no horizontal overflow, `window` blur and `visibilitychange` release held input,
`lang="es"`, every control has an accessible name, a `role=status` live region exists, reduced motion disables
squash/rotation/bob, **zero page errors, zero console errors, zero failed requests** on all six profiles.

Headless performance (informative only, **not device results**; WebKit on Windows is software raster):

| Profile | Arena 8 actors q256 | Arena 8 actors q128 | Family 8 |
|---|---|---|---|
| Chromium desktop / Pixel 7 emulation | 60 fps, p95 16.8 ms, JS heap 9.5 MB | 60 fps | 60 fps |
| Firefox desktop | 141 fps, p95 7.4 ms | 144 fps | 127 fps |
| WebKit iPhone 13 portrait (DPR 3) | 27.7 fps, p95 45 ms | 35.2 fps | 61 fps |
| WebKit iPhone 13 landscape (DPR 3) | 17.6 fps, p95 120 ms | 45.6 fps | 59 fps |

The WebKit numbers support the existing plan: 128 + DPR cap on phones, and a real-iPhone measurement gate. Bytes per
lab session: 0.9-1.9 MB.

Not executed: physical iPhone/Android, real (non-synthetic) window focus loss, screen reader pass, colour-contrast
audit, CPU-throttled Chromium, any network play (none exists).

### 11.4 Arena contract review (`arenas/crystal-islands/arena-contract.json`, 1.0.0-rc.1)

Adopt as the **data source**, not as rules:

- **Geometry**: flat-top axial hex, `x = 1.5q`, `y = √3(r + q/2)`, ring `max(|q|,|r|,|q+r|)`, circumradius 1, radius
  2/3/4. F02 recomputes this in `apps/shared/games/bump/arena.js` from `(q, r)` only; **no alpha, bitmap or sprite
  size is ever read for support or collision**. Tile art (`widthWorld 2.03`, anchor) is renderer-only.
- **Support**: the contract's "centre sample, prefer supported tile on shared edge" is kept as the F02 rule and tested.
  States `stable → warning (1.2 s, supports) → breaking (0.45 s, no support) → gone`; collapse only of the outermost
  non-gone ring. These are lab values: they become constants in the sim, tuned later.
- **Hex only**: the `collapse-square-*` frames are never referenced; the warning look is the `fx-crack-pink` overlay on
  `tile-hex-pink` and `fx-shards-medium`, as the contract says.
- **Props**: only `crystal-center` is used, and only as an optional obstacle. `previewCollisionRadius 0.65` is
  provisional and, combined with L4, needs a rule (P9). The 14 reserved props have no certified collision and are
  **not** used in F02/F04.
- **Character scale**: `visualWidthWorld 1.25` and `previewCollisionRadius 0.275` conflict with the character contract
  (`diameterWorldUnits 1`). The physical radius is a sim constant decided in F02 (P10); visual scale is renderer-only.
- **Projection** (`yCompression 0.57`, fit formula) is accepted for the renderer and still needs calibration on real
  devices (seams, margins). Draw order from the contract is adopted.
- **Background**: `sky-840/1600.webp` and the valid mist only. The E05 simulated transparency and the RGB checkerboard
  cloud/waterfall sheets are **excluded** and are not in the runtime package.
- **Network block** is a proposal, not a protocol; section 5 remains the plan.

### 11.5 Measured weights (E09 runtime)

| Item | Download | Decoded RGBA |
|---|---|---|
| Arena atlas 128 / 256 | 0.61 MB / 1.57 MB | 3.4 MiB / 10.1 MiB |
| Sky 840 / 1600 | 30 KB / 85 KB | 1.5 MiB / 6.0 MiB |
| 5 characters + arena + sky, q128 | 1.54 MB | 8.2 MiB |
| 5 characters + arena + sky, q256 | 4.54 MB | 28.9 MiB |

Section 6 budgets are updated: phones ≤ 1.6 MB download and ≤ 9 MiB decoded before the sprite cache; desktop ≤ 4.6 MB
and ≤ 29 MiB. The 256 sky decodes to 6 MiB for a background: F02 draws it once into a cached layer per size.

### 11.6 Additional decisions for the owner

| # | Decision | Recommendation |
|---|---|---|
| P9 | Last ring with the central crystal (L4) | Crystal deactivates when its tile becomes the last supported one, or collapse stops at ring 1 (7 tiles) and the match ends by sudden death. Recommend the second: keeps the crystal as a fixed landmark |
| P10 | Physical body radius | 0.5 (diameter 1, character contract) for every character; visual width 1.25 is cosmetic. Lab 0.275 is rejected as too small against a circumradius-1 tile |
| P11 | Arena radius for F02/F04 | Radius 3 (37 tiles) for up to 8 players; radius 2 for 1-3, radius 4 kept for later modes |

### 11.7 F02 entry criteria (vertical slice, after approval)

1. Spec in `docs/superpowers/specs/` and plan in `docs/superpowers/plans/`, with P1-P11 settled.
2. Sim in `apps/shared/games/bump/` with no DOM, no clock, fixed step 1/60, normalised inputs; **time advances by
   ticks, never by frame time** (L1 regression test: 20 fps and 144 fps drivers reach the same state).
3. One hexagonal arena from the contract geometry, optional crystal; tests for support on shared edges, collapse order,
   L4 rule, collisions/friction/acceleration/Bump/Brace/cooldown/fall/elimination, equal physics for every character.
4. Versioned catalogs `characters@1` and `arenas@1`; only the runtime WebP/JSON files imported (≈7 MB both qualities),
   loaded through the lazy Bump chunk by selection and quality, shared when repeated; Home makes zero Bump requests.
5. Canvas 2D renderer separate from the sim; per-player number badge + name, even with the same character (L5).
6. Keyboard + touch at ≥ 44 px (L2), focus/blur release, local pause, reduced motion, quality switch, landscape phone
   layout fitting the viewport (L3), memory released on close.
7. Measurements reported as measured (bytes, heap, FPS) on real devices before any target is called met.

### 11.8 Evidence

Executed 2026-12-08. Packages extracted to an isolated scratch folder; harness scripts kept in a separate folder and
not committed (the lab is external code that will not ship). Screenshots (desktop and mobile, every check above) were
reviewed and not committed: they show third-party lab UI, not Runly. Nothing published, deployed or imported into the
app.
