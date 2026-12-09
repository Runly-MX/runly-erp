# Runly Games: adding a game

Runly Games is a small set of shared pieces plus a catalog. Each game keeps its own rules, renderer and art. Read this
before starting a new game; see `docs/games/MIRAI_ORBIT.md` for a complete example.

## What is shared (`apps/desktop/src/games/shared/`)

| Module | Use |
| --- | --- |
| `fixedStep.js` | Fixed-timestep accumulator. Rules advance in equal steps (Orbit uses 1/120 s), a long frame is capped instead of replayed. Return `false` from the step callback to stop the batch (defeat). |
| `gameStore.js` | Records, preferences and flags per game, company and person: key `runly.games.v1.<game>.<companyId>.<userId>`. Corrupt values read as empty; scores are clamped. Local and unsigned: never a competitive ranking. |
| `frameStats.js` | Rolling frame intervals, p95, and the quality tier (`ultra` > `high` > `balanced` > `low`). Skips the first second of a run and stalls of 1 s or more; decides after 90 frames or 2.5 s (a 5 fps device degrades within seconds); steps down only, never up within a run. |

Also reused, not owned by games: the sound preference of `lib/mirai/sounds.js` (`miraiSounds.getPrefs()`, `setEnabled`,
`setChannel("game", true)`), so one switch rules every game; `lib/miraiCostume.js` for the person's MirAI color.

## The catalog and the host

- `games/catalog.js`: one metadata entry per game (`id`, `title`, `tagline`, `controls`, optional `tag`).
- `components/MiraiGameHost.jsx`: maps the id to a `lazy()` import. `setPlaying(true)` opens the catalog,
  `setPlaying("<id>")` a game, `setPlaying(false)` closes. `/jugar` and five taps on MirAI open the catalog.
- `games/GamesCatalog.jsx`: the catalog dialog; a cover image is imported there (it loads only when the catalog opens).
- Unfinished games are entries with `lab: true`: `visibleGames()` shows them only in development builds or with
  `localStorage["runly.games.labs"] = "1"`, so publishing `main` never exposes them (Runly Bump F02,
  `docs/games/RUNLY_BUMP_F02.md`, verified by `scripts/verify-runly-bump-lab.mjs`; F03 "Último en pie" with bots,
  `docs/games/RUNLY_BUMP_F03.md`, verified by `scripts/verify-runly-bump-f03.mjs`; F04 online rooms on the API's
  authoritative games server, `docs/games/RUNLY_BUMP_F04.md`, verified by `scripts/verify-runly-bump-f04.mjs` and the
  network lab `scripts/bump-f04-netlab.mjs`; F05 menu, invitations, stats, leaderboards and access modes
  labs/preview/off, `docs/games/RUNLY_BUMP_F05.md`, verified by `scripts/verify-runly-bump-f05.mjs`; F06 stability, installer proxy, migrations, integration and load labs plus the visual audit, `docs/games/RUNLY_BUMP_F06.md` and `docs/games/RUNLY_BUMP_F06_VISUAL_AUDIT.md`). Outside labs, the
  server can grant Bump through `GET /games/bump/access` (Founder Preview), so the catalog also shows it to those people.
- `bestLabel` (optional) shows the record of a lab entry with its own wording (Runly Bump: "Partidas ganadas").
- A game whose simulation must also run on the server keeps it in `apps/shared/games/<game>/` (pure, imported by
  desktop and API), like Runly Bump.

## Rules every game follows

1. **Nothing at Home startup.** All game code and art sit behind the host's `lazy()` import. Import art through a
   `import.meta.glob(..., { eager: true, query: "?no-inline" })` inside the game's chunk: files are emitted with a hash
   and fetched only when drawn (`?no-inline` stops Vite from base64-inlining small files into the JS).
2. **Pure rules.** Plain-data state, a seeded RNG, no DOM or clock; the view feeds steps and inputs and drains events.
   Test determinism and, for generated levels, that a skilled player always has a route.
3. **Lifecycle.** One `requestAnimationFrame` loop; stop stepping when paused; pause on `visibilitychange`/`pagehide`
   and on the Back gesture; on unmount cancel the loop, remove listeners, close the `AudioContext`, release images and
   set the canvas size to 0.
4. **Input.** Pointer (touch and mouse) on the stage with `touch-action: none`, keyboard with `e.repeat` ignored, 44 px
   minimum targets, Escape/P pause, window blur pauses. Do not use the app `DialogContent` for full-screen games: on
   phones it is a draggable sheet that a swipe closes. Use the `Dialog` root + `DialogPortal` with a full-viewport Radix
   content. Back during a run pauses: handle `onOpenChange(false)` by pausing and bump the `rearm` prop of `Dialog` so the
   next Back is caught too.
5. **Accessibility.** `prefers-reduced-motion` removes shake, flashes, trails and bobbing; the canvas has a label;
   state the game exposes for tests goes in `data-*` attributes on the canvas (no `window` debug handle).
6. **Audio** is off by default, fetched only after the person enables it, stopped on pause/background/close. Ship Ogg
   plus an MP3 fallback and fetch one set by `canPlayType` (older Safari has no Ogg Vorbis).
7. **No backdrop blur over the canvas** (measured: 14-17 fps with glass, 49-56 without). Fake glass with gradients.
8. **Quality tiers** from `frameStats`: lower DPR (down to 0.75), fewer layers and particles. Never change the rules.
9. **Raster cost.** Profile before optimizing (a Chromium trace under CPU throttle shows canvas raster as
   `LayerTreeHost::DoUpdateLayers`). On software raster a scaled `drawImage` costs several times a 1:1 copy: pre-scale
   sprites once per size (bounded cache, released on close), copy at whole-pixel positions, and put static overlays
   (vignettes) in CSS.

## Verification pattern

Unit tests next to the game (`node --test "apps/desktop/src/games/**/*.test.js"`), a browser script in `scripts/`
against a private API 4090 + a production build served by `vite preview` (dev HMR reloads the page when another
session edits files): Home makes no game request, catalog, each viewport, input, pause, background, record, close
(no rAF left, heap stable), a missing asset, and the other games still working. Run frame-rate-sensitive checks also
with `E2E_GPU=1` (hardware GPU instead of SwiftShader; thresholds unchanged): software compositing of the blurred app
dialog alone holds Saltos at 12-14 fps. Phones: `scripts/verify-mirai-orbit-mobile.mjs --engine=webkit|chromium`.
Build with `pnpm build:web` (it forces `NODE_ENV=production`; a plain `vite build` from a shell with
`NODE_ENV=development` ships a larger dev bundle). Compare assets by name without the build hash. In Playwright WebKit
on Windows block service workers after login (it hangs on the notifications worker) and expect no Web Audio there.
Real devices: `PHYSICAL_TEST_GUIDE.md`.
