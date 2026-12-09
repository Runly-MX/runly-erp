# Runly Bump F05 — plan

Spec: `docs/superpowers/specs/2026-12-09-runly-bump-f05-social-preview-design.md`. Each subphase ends with its tests and
a commit on main. No push or deploy.

## F05-A Server: access, invitations, lobby rules, guards, stats

1. Migration `20270211000000_games_social`: `game_company_settings` + `leaderboards boolean default false`,
   `preview_user_ids jsonb default '[]'`. Prisma schema in sync.
2. `apps/api/src/games/access.js`: `RUNLY_GAMES_BUMP_ACCESS` (labs/preview/off; default off in production),
   `RUNLY_GAMES_PREVIEW_COMPANIES`, `canPlay(prisma, ctx)`, `playableMembers(...)` (for invitations and the 60 s
   re-check).
3. Limits from env (pilot defaults 20/5/200); event-loop delay guard; `draining` flag; `GET /games/admin/status`, `PUT
   /games/admin/maintenance` (instance admin).
4. Room: invitation registry, `invites` in the view, host-only rematch with "ready for rematch", start/ready refused
   while draining or overloaded, `capacity`, `maxBots`.
5. Routes: invite (rules of spec §3), `GET /games/bump/invitations`, `POST .../invitations/:code/decline`, ticket
   consumes the invitation and marks the notification read, `GET /games/bump/access`, settings (leaderboards and
   preview members), `GET /games/bump/stats`, `GET /games/bump/leaderboard?period=`, `PUT /games/bump/leaderboard/opt-in`.
6. Tests: games-server tests extended (invitations, drain, guard, rematch) and a route test with a fake prisma for
   access, stats and leaderboard rules.

## F05-B Client: menu, social screens, lobby, banner

1. SDK domain methods for the new routes.
2. `BumpGame` shell: screens menu / solo / together / lobby / match / results / stats / settings / lab.
   `hud/Menu.jsx`, `online/Together.jsx` (create, code, invitations, recent), `hud/Stats.jsx`, `hud/Settings.jsx`
   (with an admin block).
3. Invitations store (`online/invite.js` with subscribe), the `MiraiGameHost` link handling (open at Together with the
   invitation highlighted), the realtime listener in the game (banner, deferred during a match), toast suppression in
   `RealtimeProvider` for `games.bump.invite` while Bump is open.
4. Lobby redesign per spec §4.
5. Catalog: Bump visible with Labs or server preview access (fetched when the catalog opens).

## F05-C Production and operations

1. `docs/DEPLOY_VPS_DEV.md` official block with the upgrade map; `docs/deployment/dns-subdomains.md` note.
2. `infra/installer/diagnose-games-ws.mjs` + test.
3. `scripts/bump-e2e-cleanup.mjs` (dry-run by default).
4. Lab: input-to-display at 150 ms RTT added to `scripts/bump-f04-netlab.mjs`.

## F05-D Validation and report

1. `scripts/verify-runly-bump-f05.mjs` (cases of spec §9).
2. Regressions: F03 (full), lab (Orbit, Saltos), F04 pairs, Runly start.
3. Report `docs/games/RUNLY_BUMP_F05.md` with commits, tests, screenshots, metrics, decisions, limitations, the visual
   polish list and the Founder Preview checklist; update `RUNLY_GAMES.md`.
