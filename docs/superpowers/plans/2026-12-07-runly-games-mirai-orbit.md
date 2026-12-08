# Runly Games + MirAI Orbit — plan

Spec: `docs/superpowers/specs/2026-12-07-runly-games-mirai-orbit-design.md`. Commit after each verified block, on main, no push.

1. G0 baseline: measure Home startup requests/bytes on the private pair (API 4090, web 5290) before any change.
2. G1 foundation: `games/shared/{fixedStep,gameStore,frameStats}.js` + tests; `games/catalog.js`; host opens a catalog
   (`GamesCatalog.jsx`); `/jugar` title. Verify Saltos opens from the catalog and plays as before.
3. G2 engine: `games/orbit/engine.js` + deterministic tests (perfect-angle geometry, capture, energy, score, combo,
   regions, bot over many seeds, hazards clear of the route, power-ups, pause = no steps, restart = fresh state).
4. G3 assets + renderer: curate `assets/games/orbit/` (rebuild ribbons from source PNGs), `assets.js`, `render.js`,
   `audio.js`.
5. G4 suit: `suit.js` (V2 color mapping, flight recolor) + tests; wardrobe panel.
6. G5 shell: `OrbitGame.jsx` states, tutorial, records, pause/resume, exit to catalog.
7. G6 browser: `scripts/verify-mirai-orbit.mjs` — Home has no Orbit requests, 320/390/768/1280 screenshots, keyboard,
   touch, pause on hidden, close leaves no RAF, frame timing (also CPU-throttled), Saltos regression.
8. G7: docs (`docs/games/RUNLY_GAMES.md` for future games), release checklist, closing report.
