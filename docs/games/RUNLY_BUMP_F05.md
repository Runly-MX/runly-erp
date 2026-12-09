# Runly Bump F05: social experience and Founder Preview readiness

Spec: `docs/superpowers/specs/2026-12-09-runly-bump-f05-social-preview-design.md`.
Plan: `docs/superpowers/plans/2026-12-09-runly-bump-f05-social-preview.md`.

Numbering stays as in F01 §9. F05 is still "Network certification": it closes F04's open criterion (input latency at
150 ms RTT, measured below) and adds the social scope. From F07 it brings forward only the security review and the
preview rollout plan. F06 is untouched. Nothing was deployed, pushed or published. Labs stays enabled.

## 1. Commits

| Commit | Content |
|---|---|
| 3cee49450 | Spec and plan, including the F01-F04 closing audit (spec §1) |
| 57fd6823b | F05-A server: access modes (labs/preview/off), invitations in the room (15 min TTL, 60 s cooldown, decline), host-only rematch, maintenance drain, overload guard, pilot limits, stats and leaderboards, migration `20270211000000_games_social` |
| 12cc12dad | F05-B client: main menu, Jugar con compañeros, invitation cards and in-game banner, lobby with portraits, host, ready state, connection, bots, capacity and notices; stats, settings, company admin, preview members |
| 27f0935bf | F05-C production: nginx upgrade block, `scripts/diagnose-games-ws.mjs`, `scripts/bump-e2e-cleanup.mjs`, input confirmation metric |
| ea34cd0d9 | F05-D: `GET /games/bump/invitable`, `scripts/verify-runly-bump-f05.mjs`, F03/F04/lab scripts on the new menu, socket open guard |

## 2. Decisions

- **P7 changed by the F05 brief.** F04 recorded P7 as "history only". F05 adds leaderboards that are **off by default per
  company**: a company admin turns them on, and each person opts in (`UserPreference` `games.leaderboard:<companyId>`).
  Ranked matches are those with at least 2 people. Matches against bots appear only in the player's own stats. Solo
  matches against bots on the device are never sent to the server. A cancelled match records nothing, so it never
  counts as a loss. There are no prizes and no coins. P4, P6, P8 and the 20 s inert body are unchanged (F04 spec §2).
- **Access modes** `RUNLY_GAMES_BUMP_ACCESS`:
  - `labs` is the default outside production; `off` is the default in production.
  - Unknown values resolve to `off`.
  - `preview` requires the company in `RUNLY_GAMES_PREVIEW_COMPANIES` and the person in that company's list (at most
    50, chosen by a company admin).
  - Removing someone from the list closes their live seat at once (close 4403, verified).
- **Invitations reuse notifications.**
  - Delivery uses `notificationService.publish` (`games.bump.invite`, one dedupe key per room, 15 min expiry). The
    notification is marked read on accept or decline.
  - With Bump open, the Runly toast is suppressed and the game shows its own banner. The game never opens or joins by
    itself: a link opens Bump on the invitation, and joining always needs "Unirse".
- **Who can be invited.** `GET /games/bump/invitable` lists active human members who can play now. The chat picker was
  dropped here because it filters by chat access, so it hid valid coworkers and listed people without Bump access.
  Invite ids are re-checked on the server (`access.playable`).
- **Overload guard.** It uses event-loop utilization over 10 s (threshold 0.75) instead of the delay histogram, which
  reads about 30 ms at idle on Windows. When busy or draining, no new rooms or starts are allowed, and the reason
  reaches the lobby.
- **Pilot limits** (environment variables, with ceilings):
  - 20 rooms (`RUNLY_GAMES_MAX_ROOMS`)
  - 5 per company (`RUNLY_GAMES_ROOMS_PER_COMPANY`)
  - 200 sockets (`RUNLY_GAMES_MAX_SOCKETS`)

  The lab's 50 concurrent rooms are not taken as capacity: they ran on this development machine, not on a VPS.
- **One open room per host.** Asking for a second room returns the open one.

## 3. Tests and verification

All runs used the private pair (API 4090, web 5290), with users of the "Runly Pruebas E2E" company only.

| Run | Result |
|---|---|
| Unit: `apps/api/src/games/__tests__`, `apps/shared/games/bump/__tests__`, `scripts/__tests__/diagnose-games-ws.test.mjs` | 49/49 |
| `verify-runly-bump-f05.mjs` (API rules + two Chromium users) | 44/44 |
| `verify-runly-bump-f05.mjs --preview` (API with `RUNLY_GAMES_BUMP_ACCESS=preview`) | 8/8 |
| `verify-runly-bump-f04.mjs` (Chromium/Firefox desktop pair, WebKit/Chromium phone pair with network cut) | desktop pair passes. The phone pair had 2 failures, both fixed: one in the script (F05 error wording) and one in the client (auth sent on a socket closed while opening). It then passed 22/22 twice |
| `verify-runly-bump-f03.mjs` (solo, all profiles) | 345/345 |
| `verify-runly-bump-lab.mjs` (lab, Orbit, Saltos) | 139/139 |
| `diagnose-games-ws.mjs` against the private API | ok (close 4401). A wrong origin gives 403 with the explanation |

F05 coverage:
- **Invitations:**
  - Bump closed: toast, no auto-open.
  - Bump open: banner, no toast, menu count.
  - The link shows the card without joining.
  - Accept and decline each read the notification.
  - No re-invite inside 60 s.
  - A foreign or unknown id is skipped as `no_access`.
  - A non-member cannot invite.
- **Lobby:**
  - Capacity of 8 with bots.
  - A guest cannot change settings or start.
  - Host change when the host leaves.
  - Host-only rematch, where a guest's press only marks it ready (browser, F04 script).
- **Stats and settings:**
  - Stats split between multiplayer and with bots.
  - Leaderboard closed while off; hidden until opt-in; week, month and all-time.
  - A member cannot change company settings.
  - Turning multiplayer off asks for confirmation; once off, access says so and no rooms can be created.
- **Preview:**
  - An outsider cannot create rooms, get a ticket or be invited.
  - An added member joins.
  - Removal revokes the live seat.

Covered by unit tests only, because the E2E company has just two test users:
- simultaneous invitations from two hosts;
- a full room (8 people);
- expiry (short TTL);
- invitations refused while a match is playing.

The maintenance endpoint is also unit-tested only: the E2E user is not the platform owner, so the API answers 403.

Screenshots: `.e2e/shots/runly-bump-f05/` (menu, toast, invitation card, banner, lobby, stats, settings confirmation), and
`.e2e/shots/runly-bump-f05-probe/` (menu, together, stats, settings, setup and lobby at 1280x800, 390x844 and 844x390).

## 4. Network: input confirmation at 150 ms RTT

`scripts/bump-f04-netlab.mjs` now reports how long an own input waits until a server snapshot includes it. Your own
Bumpy is predicted locally, so it moves on the next frame (one frame at 60 Hz) whatever the RTT. The confirmation
time bounds how long a misprediction can stay on screen before it is corrected.

Lab: 4 people + 4 bots, 10% jitter, 20 s per point. Results in `.artifacts/bump-f04/netlab.json`.

| RTT | confirmation mean / max | replay max (ticks) |
|---|---|---|
| 20 ms | 108 / 152 ms | 7 |
| 50 ms | 150 / 239 ms | 14 |
| 100 ms | 202 / 263 ms | 14 |
| **150 ms** | **255 / 339 ms** | 18 |
| 250 ms | 366 / 414 ms | 23 |

The cost on top of the RTT is about 90-100 ms: input batching (2 frames), the server's one-frame-per-tick queue, and a
snapshot every 3 ticks. I tried trimming the server queue to 3 frames. It gained about 15 ms and caused as many starved
ticks as it trimmed, so it was reverted. Lowering this further (for example a snapshot every 2 ticks) changes
bandwidth and is left as a decision for F06, measured on real devices.

## 5. Production: WebSocket path

The official host nginx in `docs/DEPLOY_VPS_DEV.md` (step 6) had no Upgrade headers, so online play could not work
behind it. It now has the `map $http_upgrade $connection_upgrade` block and a `location /api/games/ws` with
Upgrade/Connection, `X-Forwarded-Proto`, and 120 s read/send timeouts (the server pings every 10 s).

Responsibility: whoever administers the host nginx of each VPS applies that block. The installer does not generate
the main site block, and website domains (`infra/installer/lib/website-domains-nginx.mjs`) already send Upgrade.
Custom domains that proxy the API need the same location.

No real server was modified. After applying it:
`node scripts/diagnose-games-ws.mjs --api https://<host>/api`

Configuration, single process, drain before a restart, and rollback are in `RUNLY_BUMP_F04.md` §6. F05 adds:

- `RUNLY_GAMES_BUMP_ACCESS`, `RUNLY_GAMES_PREVIEW_COMPANIES`, and the three limits above.
- **Drain before an update:**
  1. `PUT /games/admin/maintenance {"draining":true}` (platform owner) stops new rooms and starts.
  2. `GET /games/admin/status` until `rooms` is 0 or only lobbies remain.
  3. Update, then `{"draining":false}` (a restart resets it).
- **Single process.** Tickets are signed with a per-process key, so a second replica fails closed (tickets are
  rejected). Never scale the API horizontally while games are on.

### Migrations

`20270210000000_games_match_results` and `20270211000000_games_social` follow `20270209000000` in order, and
nothing newer exists. Both are additive: two new tables, then two columns with defaults (`leaderboards false`,
`preview_user_ids '[]'`). Code from before F05 ignores the new columns, so rolling back the image needs no database
change.

If the columns must go:
`ALTER TABLE game_company_settings DROP COLUMN leaderboards, DROP COLUMN preview_user_ids;`
Applied migrations are never edited.

Both were applied on the development database with `prisma db execute` + `migrate resolve`. **A `prisma migrate deploy`
on an empty database was not run in this phase.**

## 6. E2E data cleanup

Command: `node --env-file=.env scripts/bump-e2e-cleanup.mjs --company <id> [--apply]`

What it does:
- Dry run by default.
- Refuses any company whose name lacks "E2E".
- Deletes only that company's games data: match results, games settings, "games" notifications, and the leaderboard
  opt-in for that company.
- Never touches users or memberships. The E2E company also has non-test members, so disabling memberships was ruled out.

Current dry run: 9 results, 1 settings row, 1 notification, 1 opt-in. Not applied: the data still serves the F05
checks. Run it with `--apply` when the owner decides.

## 7. Visual and audio review

Fixed from the screenshots:
- switch labels dark on the dark game surface (contrast);
- member names truncated in the two-column lobby (the state moved to the second line);
- bot card text wrapping;
- decorative gradient on the menu title replaced by solid text.

Polish list (not done, Art RC2.1 stays frozen):
- On desktop the open invite panel pushes "Estoy listo / Iniciar" below the fold at 800 px. A sticky action row would
  help.
- The invite list shows long lists of test users. Search is worth adding once a company passes about 30 members (the
  list is capped at 30 today).
- The HUD connection chip and the "Labs" badge share the top-left corner.
- Lighting and depth: no changes. D4/D7/D8 stay accepted.

Audio (`audio.js`, synthesized with Web Audio, off until the person turns on the shared game sound). Reviewed from the
code only; nobody listened on a device:
- With 8 players, every hit between others plays `hitFar` and every fall plays `fall`, so a busy round can stack
  cues. Capping simultaneous voices or skipping `hitFar` online is the likely fix.
- `sudden` uses a sawtooth that may sound harsh on phone speakers.
- Cues are short and the volume is the same in solo and online. Listening on real phones belongs to the device QA.

## 8. Founder Preview checklist (not activated)

- [ ] Owner approves the preview companies and their admins.
- [ ] Image built from a commit that contains ea34cd0d9 (no images published in F05).
- [ ] Migrations `20270210000000` and `20270211000000` applied with `prisma migrate deploy` (first time on that
      database).
- [ ] Host nginx block from `DEPLOY_VPS_DEV.md` step 6 applied; `nginx -t`; reload.
- [ ] `node scripts/diagnose-games-ws.mjs --api https://<host>/api` prints `[ok]`.
- [ ] API environment:
  - `RUNLY_GAMES_REALTIME` on;
  - `GAMES_WS_ALLOWED_ORIGINS=https://<host>`;
  - `RUNLY_GAMES_BUMP_ACCESS=preview`;
  - `RUNLY_GAMES_PREVIEW_COMPANIES=<ids>`;
  - limits left at the pilot defaults;
  - a single API process.
- [ ] Each preview company admin opens Bump > Ajustes and picks the members, keeping leaderboards off unless the
      company wants them.
- [ ] Observability: `GET /games/admin/status` (rooms, connections, loop utilization, draining, busy), API logs for
      `games` closes 4401/4403/4429.
- [ ] Two people on two physical phones: invitation, match, reconnection, rematch.
- [ ] Rollback ready: `RUNLY_GAMES_BUMP_ACCESS=off` (instant, no image change), or the previous image (columns stay,
      harmless).

## 9. Limitations and open items

- No physical phone tests (pending, as in F04).
- Simultaneous invitations from two hosts and the full room are unit-tested only.
- The maintenance endpoint was not exercised through the API on this instance (unit only).
- Leaderboard week and month use UTC boundaries, not the company time zone.
- The overload threshold (0.75) and the pilot limits are not measured on a real VPS.
- `prisma migrate deploy` from an empty database was not run.
- The input confirmation cost (RTT + ~100 ms) is documented, not reduced.
- The E2E cleanup is prepared but not applied.
