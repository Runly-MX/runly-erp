# Runly Games + MirAI Orbit — design (G0)

Status: approved for implementation by the owner's master prompt (2026-12-07). Source package: `mirai-orbit-v1.5-rc.zip`
(V1.5 RC, 251 checksums verified 2026-12-07), extracted locally to `.artifacts/mirai-orbit/` (git-excluded, never committed).

## 1. G0 audit (what exists, verified by reading the code)

| Area | Reality in the repo | Consequence |
| --- | --- | --- |
| Saltos | `lib/miraiGame.js` (pure rules, variable dt), `lib/miraiGameView.js`, `miraiGameDraw.js`, `miraiGameArt.js`, view `app/home/MiraiGame.jsx` (a `Dialog size="md"`). | Untouched. Its rules, art, key and dialog stay as they are. |
| Entry | `components/MiraiGameHost.jsx` (in `RunlyApp`), lazy; opened by `setPlaying(true)` from `/jugar` (`lib/universal/miraiCommands.js`) and five taps on MirAI. | The host gains a games catalog; `/jugar` and the five taps open the catalog. |
| Catalog | None. | New, minimal (`src/games/catalog.js`). |
| Records | Saltos: `localStorage` `runly.mirai.game.saltos.<userId>`, user only, not company. | Orbit uses a company + user scoped key. Saltos keeps its key (no behavior change). |
| Customization | `lib/miraiCostume.js`: device-wide `runly.mirai.costume` (`hat`, `glasses`, `extra`, `color` hex). MirAI V2 is an SVG orb avatar (`lib/mirai/*`, `assets/mirai/v2`). | Orbit's MirAI is a different raster character (white astronaut, 320 px front cutouts). Shared contract = read the V2 `color` (and nothing is written back). |
| Sound | `lib/mirai/sounds.js` service, WAV, channels `character`/`game`, off by default, prefs per device. | Orbit reuses the same preference (enabled + `game` channel) through the service API; its own playback handles OGG loops. |
| Dialog | `@runly/ui` `DialogContent` is a draggable bottom sheet on mobile. | A swipe would close a game. Orbit uses the `Dialog` root + `DialogPortal` with a full-viewport Radix content (same primitive, focus trap, aria-modal), Escape pauses instead of closing. |
| Tests | `node --test`, desktop `type: module`; browser checks are Playwright scripts in `scripts/verify-*.mjs` against a private API 4090 / web 5290 pair. | Same pattern for Orbit. |

Package findings: `engine.mjs` (2.8 KB, one planet ahead, assist snaps fully inside the 0.34 rad window, no hazards or
power-ups), `game.mjs` (DOM ids, `window.orbitDebug`, unscoped `localStorage`, flight pose never carries color or
accessory). Portrait backgrounds are a 5.5x upscale of a 173 px strip (blurry); the `cradle/crystal/solar.webp` verticals are
plain procedural gradients; the rich art is the 2172 x 235 liquid panoramas. Animation atlases (764 KB) are pose
transforms, not drawn frames; the prototype does not use them. Audio is Ogg Vorbis (no Safari/iOS guarantee).

## 2. Architecture

```
src/games/
  catalog.js            game list (id, title, tagline, cover) — pure
  GamesCatalog.jsx      catalog dialog (lazy, part of the host chunk)
  shared/fixedStep.js   fixed-timestep accumulator with a frame cap — pure
  shared/gameStore.js   company + user scoped records and preferences — pure, storage injected
  shared/frameStats.js  rolling frame timing (p95) and quality tier decision — pure
  orbit/engine.js       Orbit rules: orbit, launch, assist, capture, energy, score, hazards, power-ups, route checks — pure
  orbit/suit.js         suit variants, V2 color -> suit mapping, cyan recolor of the flight pose — pure
  orbit/assets.js       runtime asset URLs (hashed by Vite) + image loader with dispose
  orbit/render.js       Canvas 2D renderer (backgrounds, parallax, planets, hazards, character rig, effects)
  orbit/audio.js        WebAudio sfx + region ambient loops, gated by the shared sound preference
  orbit/OrbitGame.jsx   full-viewport shell: menu, tutorial, play, pause, defeat, record, wardrobe, HUD
src/assets/games/orbit/ curated runtime subset of the package (no concept/, previews/, audio/source/, atlases, HTML)
```

Shared is deliberately small: a fixed-step loop, scoped storage, frame stats and the catalog. Each game keeps its own rules,
renderer and art. Saltos is not migrated (its variable-dt loop and storage are left as they are; migrating would change
behavior for no user gain).

## 3. Orbit rules (engine)

- World 420 x 740 logical px, fixed step 1/120 s, seeded xorshift RNG; same seed + same inputs = same run.
- Orbit at `r + 26` around the current planet, angular speed 1.65 rad/s rising to 2.45 with difficulty; after 8 planets the
  direction can alternate.
- Launch: tangential impulse (435 px/s). The exit window is `|err| < 0.34 rad` from the angle whose tangent passes through
  the target center; inside it a bounded correction (0.30 rad falling to 0.16) steers toward the target. Perfect window
  0.11 rad (0.08 at max difficulty).
- Flight: gentle gravity capture inside 2.2 x the target's capture radius (bounded acceleration); capture at `r + 26`.
  Miss = out of bounds or flight time over the limit. Black holes pull; touching one, an asteroid or a comet without a shield
  ends the run.
- Energy 100: orbit drain 1.25/s (+0.6 at max difficulty), launch 6, capture +14, perfect +4, crystal +6. Zero = defeat.
- Score: new planet 100, perfect 75 + combo 15 per step (cap 5), star 10, crystal 50, region change 500. No repeat visits.
- Regions every 6 planets: cradle -> crystal -> solar (loop).
- Hazards (progressive): asteroid from planet 4, comet (solar flare art in the solar region) from 10, black hole from 16.
  Each is placed or timed so the perfect route stays clear (asteroid clearance from every assisted segment in the window;
  comets cross periodically with at least half of each period clear; black-hole pull bounded so a perfect launch lands).
- Power-ups (from planet 3, on the ideal line): shield (absorbs one hazard), magnet (three flights: bigger pickup and
  capture margins), time warp (orbit 40 percent slower for 6 s).
- Tutorial (first run per company + user): three practice planets with no energy drain; a miss returns to the planet.
- Every generated hop is checked with `routeCheck`; tests drive a bot that launches only at the perfect angle across many
  seeds and must never lose.

Score is local and not trustworthy for any competitive ranking; a leaderboard would need server-side run validation (seed +
input log replayed by the API) — out of scope.

## 4. Art and MirAI compatibility

Use the package's runtime sprites as the real art. Backgrounds are composed vertically from the liquid panoramas (rebuilt from
the 2172 px sources as WebP) as parallax ribbons over the procedural vertical gradient and the two star layers.
Orbiting MirAI is the motion rig (torso, arms around shoulder pivots, head around the neck, expression); the suit is one of
four variants, defaulting to the variant nearest the person's V2 MirAI color. The flight pose is recolored to the suit at
load time and wears the head accessory (halo, antenna). V2 hats and glasses are drawn for the orb avatar's geometry and are
not mapped onto this character: compatibility is color only, and that is what the UI states.

## 5. Performance budget

| Item | Budget |
| --- | --- |
| Home startup | zero Orbit requests; host chunk grows only by the catalog code |
| Orbit JS (lazy chunk) | <= 45 KB minified (estimate; measured 57.4 KB / 19.3 KB gzip, accepted: see `docs/games/MIRAI_ORBIT.md`) |
| Orbit images on first play | <= 700 KB (one region + character + planets) |
| Audio | fetched only after the person enables sound; <= 300 KB total |
| Frame time | 60 FPS target; auto-degrade when p95 > 22 ms over 2 s (DPR, ribbons, particles) |
| Close | no RAF, timers, listeners or AudioContext left |

## 6. Out of scope (stated, not silently skipped)

Server leaderboard, V2 hats/glasses on the Orbit character, drawn animation frames, the portal power-up, native vertical
illustrations (need new art), physical device runs (need hardware).
