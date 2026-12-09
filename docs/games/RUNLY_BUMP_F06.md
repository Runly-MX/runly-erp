# Runly Bump F06: premium experience foundations and Founder Preview readiness

Spec: `docs/superpowers/specs/2026-12-09-runly-bump-f06-premium-preview-design.md`
Plan: `docs/superpowers/plans/2026-12-09-runly-bump-f06-premium-preview.md`

**Founder Preview stays off.** Nothing was pushed, published or deployed. No real server, database, user, membership
or permission was modified.

## 1. Commits

| Commit | Content |
|---|---|
| 6b080beea | spec and plan (numbering decision §0) |
| fdc7bf268 | F06-C: installer integration for the games WebSocket proxy (`games-proxy.mjs`); read-only report after every setup/update |
| ed4c33422 | F06-B: socket race fixes, company change leaves the room, ticket limit 60/min, deterministic race tests, socket stress |
| 3e1ca0535 | F06-C/D: real nginx proxy lab, disposable Supabase migration lab; installer 2026.12.09.2 |
| ec2ade140 | F06-E: integration lab on a disposable Supabase; shared `scripts/lib/disposable-supabase.mjs` |
| b3c0f9c0c | F06-H: cleanup filters validated against the disposable database |
| 58e243770 | F06-B: the test harness tells Playwright mock noise apart from Runly socket errors |
| 323d4a312 | F06-F performance lab and F06-A capture script |
| (this commit) | visual audit, asset inventory, "1 pt" plural, this report |

## 2. Decisions

- **Numbering** (spec §0). The F01 roadmap calls F06 "more modes and art" and F07 "integration and release prep".
  - The F06 number stays.
  - The art/UI/audio part becomes an audit plus foundations.
  - The modes (Survival Together, Bump Ball, Crystal Rescue) are deferred and not started.
  - Installer, migrations, checklist and load limits move forward from F07.
  - Accessibility review, security review and mobile certification stay in F07.
- **Proxy ownership.** The installer does not own the administrator's nginx `server {}`. It owns one snippet,
  `/etc/nginx/snippets/runly-games-ws-<prefix>.conf`, which the site includes. Custom configuration stays the
  administrator's.
- **Ticket rate limit** raised from 20 to 60 per minute per user. Rooms stay at 6 per minute.
- **Rooms count people up to capacity; bots fill the free places.** Leaderboards off by default with individual
  opt-in, separate personal and competitive stats, and the current input queue are all unchanged, as approved.
- **F06-G scope.** Only the plural fix shipped. The audit's foundations involve artwork and owner-level choices: a
  shared volume and the menu art direction. The brief asks for the inventory before any major artistic redesign, so
  they are proposed in the audit (§3-4), not implemented.

## 3. F06-A: visual audit

Documented in `docs/games/RUNLY_BUMP_F06_VISUAL_AUDIT.md`.

- 118 real captures: desktop, phone portrait and phone landscape, light and dark shell, none missed.
- ZIP: `.e2e/shots/runly-bump-f06/runly-bump-f06-captures.zip` (local, git-ignored).
- Main findings:
  - the catalog card has no Bump art;
  - characters are small on phone portrait;
  - player identification relies on small floating markers;
  - the menu and panels lack the jelly material of the match;
  - the lobby's action row falls below the fold.
- Asset inventory: 8 assets (A1-A8) and 5 UI-only changes (U1-U5), prioritized.

## 4. F06-B: realtime stability

### The F05 defect

Root cause, in the client (`connection.js`):
- a replaced or disposed socket could still deliver messages, including a late "welcome" that set the status to open;
- the open handler could run on a socket that was already closing;
- timers kept running after a final close.

Fix:
- only the current socket may change state (`current()` guard);
- the open handler checks `readyState`;
- one terminal `finish()` clears the timers and pings.

Also fixed:
- unmounting Bump leaves the room, and a late `enterRoom` after unmount is ignored;
- changing company while in a room leaves it, with the message "Cambiaste de empresa: saliste de la sala.";
- invitations are cleared on token or company change.

A second cause was found while stressing: after about 20 drops in a minute, a phone was refused tickets (429) until
its 25 s retry window ran out. The ticket limit is now 60 per minute.

### Evidence

| Test | Result |
|---|---|
| `apps/desktop/src/games/bump/__tests__/connection.test.js`: 10 deterministic race tests (fake socket, mocked timers): close before open, during authentication, stale welcome, queued open on a closing socket, final close, retry exhaustion, dispose during a pending ticket, replaced socket | 10/10. Against the pre-fix code, 3 fail, which reproduces the defect |
| `scripts/bump-f06-socket-stress.mjs`: close before open, during authentication, drops, 30 paced cycles, 5 leave/create cycles, closing the game while a connection is pending (Chromium desktop and WebKit phone) | 14/14; 56 sockets and 30 recoveries per browser, 0 errors |
| F04 two-phone match (`verify-runly-bump-f04.mjs --only=phones`), repeated | 5 + 8 + 8 runs |

### Repeated phone runs and the console message

The two-phone match was repeated in three batches:
- first batch: 4 of 5 runs passed;
- second batch: 6 of 8 passed;
- third batch: 8 of 8 passed, after the harness fix described below.

The failures were the console message "WebSocket is already in CLOSING or CLOSED state", on the guest whose link the
test cuts. Its source is Playwright's WebSocket mock (`_apiSendToPage` in playwright-core): server messages still in
flight hit the page-side socket that the test just closed. The evidence:
- the message has no source URL (an injected script);
- it appears only on the cut guest;
- the bundle in use contains the fix.

Runly code sending on a closed socket would raise an uncaught `pageerror` from its bundle. `pageerror` is still
counted, and only this exact URL-less message is set aside.

The defect is not declared closed on "it stopped appearing". The deterministic tests reproduce it and pass, the stress
covers the brief's scenarios, and the remaining noise has an identified source outside Runly.

### Brief scenarios covered

| Scenario | Covered by |
|---|---|
| close before login; close during authentication | unit tests and stress |
| fast screen change; repeated room open/close | stress, 5 cycles |
| consecutive reconnections | stress, 30 cycles |
| closing the game while a connection is pending | unit tests and stress |
| suspend/resume | covered by the F04 hidden-tab path, unchanged |
| company change | new client code (BumpGame companyRef effect) and the access-effect reset; covered by code only, no automated browser test |
| permission revocation | integration lab, below |

## 5. F06-C: installer and update

### What was built

- `infra/installer/games-proxy.mjs` with these commands:
  - `status` (read-only, exit 2 when not ok);
  - `snippet`;
  - `install` (refuses to overwrite a file Runly did not write, runs `nginx -t`, restores the previous file on failure,
    then reloads);
  - `remove` (refuses while a site still includes the snippet);
  - `probe` (one Upgrade request).
- Library: `infra/installer/lib/games-proxy.mjs`.
- `setup-local.mjs` and `setup-external.mjs` print a read-only report at the end of every install and update. It
  never edits nginx.
- Installer release: 2026.12.09.2.
- Env examples document `RUNLY_GAMES_*`.
- The installer README has a "Runly Games" section.

### How it works

- Public path: `<API base path>/games/ws`, for example `/api/games/ws`. The backend path is `/games/ws` on
  `127.0.0.1:<RUNLY_API_HOST_PORT>`.
- Upgrade and Connection are set literally, so no `map` block is needed.
- `X-Forwarded-*` headers are passed; read and send timeouts are 120 s; buffering is off. WSS ends in the site's TLS
  server block.
- Custom domains: the host comes from `VITE_RUNLY_API_URL`. Another domain needs the same include in its server block.
- Turning multiplayer off needs no proxy change: set `RUNLY_GAMES_REALTIME=off` and update.
- Operational rollback: remove the include, `nginx -t`, reload, then `games-proxy.mjs remove`.

### Real nginx lab

`scripts/bump-f06-proxy-lab.mjs` runs `nginx:1.27-alpine` in front of the private API. Result: 8/8.

| Check | Result |
|---|---|
| A site without the snippet passes `nginx -t` | pass |
| The analyzer reports that site as `missing-upgrade` | pass |
| The upgrade probe without the snippet | fails, as expected (HTTP 401) |
| With the include: `nginx -t` | pass |
| With the include: analyzer state | `ok-snippet` |
| With the include: upgrade probe | 101 |
| `diagnose-games-ws.mjs` through nginx | reaches the games server (4401 on a fake ticket) |
| A broken snippet | refused by `nginx -t` |

Installer suite: 121/121.

### Not verified

- The install command's `systemctl reload` path on a real host. Only `nginx -t` in a container and the restore path on
  Windows were exercised.

## 6. F06-D: migrations

`scripts/bump-f06-migrations-lab.mjs` runs on disposable containers that copy the installer's stack: the
`supabase/postgres:17.6.1.136` image with the installer's init SQL, plus `supabase/gotrue:v2.189.0` and
`supabase/realtime:v2.102.3`. The history needs those two services: migrations reference `auth.sessions` and
`realtime.messages`, which they create. Result: 21/21.

| Check | Result |
|---|---|
| Clean install: `prisma migrate deploy` of the whole history | 331/331 in 5.9 s |
| Games migrations last and in order (`20270209000000` > `20270210000000` > `20270211000000`) | pass |
| Re-run is a no-op; `migrate status` up to date | pass |
| Upgrade from `20270209000000` with existing companies | applies exactly the two games migrations in 1.7 s; company rows untouched (fingerprint) |
| Clean and upgraded databases have the same games schema | 32 objects |
| PK, unique `match_key`, FKs to company with `ON DELETE CASCADE`, `(company_id, ended_at)` index | pass |
| RLS on; no grants to anon/authenticated | pass |
| F05 defaults | pass |
| Duplicate match key, unknown company and uuidv7 ids | duplicate key and unknown company refused; ids are uuidv7 |
| Cascade on company delete; other company untouched | pass |
| Code from before F05 still writes; new columns take their defaults | pass |
| Rollback of F05 (drop the two columns, forget the row) and re-apply | pass |
| Full games rollback and re-apply | pass |
| No drift against `schema.prisma` | pass |

## 7. F06-E: integration lab

`scripts/bump-f06-integration-lab.mjs` runs the real `createGamesRouter`, games server, access rules, result writer and
statistics over HTTP and WebSocket. It uses a disposable migrated database with lab identities: two companies, ten
people and a bot. Only authentication is a double; the active-company check reads the lab membership. Result: 48/48.

Covered:
- 8 people in one room, and a 9th refused (409 full);
- bots clamped to the free places;
- the host leaving, and the next member taking over;
- reconnection inside the drop window, and removal after it;
- the room closing when empty;
- a full match saved: the row, history for a participant and not for others, personal stats in the right bucket;
- a match every person leaves, closed without a result;
- leaderboards:
  - off by default (403);
  - only an admin can turn them on;
  - empty until someone opts in;
  - then only that person is listed;
- invitations:
  - from two hosts to the same person;
  - to a person already in another room;
  - another company and a bot skipped;
  - one notification per batch;
  - decline;
  - accept consumes the invitation;
  - expiry;
- company isolation for tickets and invites;
- revoked access: a disabled membership is dropped by the periodic re-check (4403 after 38 s; the check runs every
  60 s) and gets no new ticket;
- drain:
  - only the owner may drain;
  - no new rooms while draining (503);
  - a lobby cannot start;
  - back to normal after;
- company multiplayer off:
  - rooms closed with 4423;
  - access reports it as disabled;
  - history and stats still answer;
- instance realtime off (`RUNLY_GAMES_REALTIME=off`):
  - access reports it as off;
  - rooms answer 503;
  - history, stats and leaderboard still answer;
  - no socket endpoint.

Solo play needs no server, so these checks show that turning online off cannot break it.

## 8. F06-F: performance

`scripts/bump-f06-perf.mjs` runs the games server inside the API image (`raulbellosom/runlyerp:api-latest`, Node
22.23.5) with `--cpus=1 --memory=1g`. Clients run on the host with the real client code. Result: 5/5.

### Measured

On this machine, a Docker Desktop core:

| Step | Sockets | CPU (% of 1 core) | RSS | Event loop | Tick cost p50/p95/p99 | Lateness max | ERP p99 | Down per player |
|---|---|---|---|---|---|---|---|---|
| idle | 0 | — | 72 MB | — | — | — | 2.5 ms | — |
| 1 room (2 people + 2 bots) | 2 | 4.6 | 79 MB | 0.03 | < 0.36 ms | 0 | 3.9 ms | 5.8 KB/s |
| 5 rooms | 10 | 9.1 | 83 MB | 0.06 | < 0.25 ms | 0 | 4.2 ms | 5.0 KB/s |
| 10 rooms | 20 | 12.9 | 93 MB | 0.10 | p99 0.19 ms | 0 | 3.8 ms | 5.0 KB/s |
| 20 rooms (pilot maximum) | 40 | 21.8 | 97 MB | 0.16 | p99 0.16 ms | 0 | 7.4 ms | 5.0 KB/s |
| 4 rooms of 8 people | 32 | 12.9 | 99 MB | 0.09 | p99 0.28 ms | 0 | 3.4 ms | 6.6 KB/s |

Per player up: 0.8 KB/s. Reconnections: 0 in every step.

| Probe | Result |
|---|---|
| Capacity | past 20 rooms, new ones get `server_full`; no crash |
| Drain with 3 matches running | matches keep ticking; new rooms refused |
| Backpressure: one reader stalled for 25 s | everyone else keeps playing. The slow and dead counters stayed at 0, because the kernel and Docker buffers absorbed about 150 KB. The hard buffer close (1 MB) is covered by the F04 unit tests, not reached here |
| Overload guard: ERP-like load saturating the CPU (loop utilization 0.997) | new rooms refused as `busy` after 13 s (the guard samples every 10 s) |
| Release | all connections gone; heap back to 9.3 MB (idle about 9 MB) |

### Proposed Founder Preview limits

These are proposals, not measurements. Keep the pilot defaults:
- `RUNLY_GAMES_MAX_ROOMS=20`;
- `RUNLY_GAMES_ROOMS_PER_COMPANY=5`;
- `RUNLY_GAMES_MAX_SOCKETS=200`;
- 2 sockets per user;
- busy ratio 0.75;
- single process.

Why:
- At the maximum, games used about a fifth of one core and about 25 MB over idle, leaving the rest of the core to the
  ERP.
- A real VPS core may be slower than this machine's, and the ERP process carries far more than this lab.
- So nothing is raised until real-VPS measurements exist.

## 9. F06-H: Founder Preview checklist (updated, not activated)

- [ ] Owner approves the preview companies and their admins.
- [ ] Image built from a commit that contains the F06 commits. No images were published in F06.
- [x] Migrations certified with `prisma migrate deploy`: clean install, upgrade, idempotency, rollback.
      Verified: 2026-12-09 (`bump-f06-migrations-lab.mjs` 21/21, disposable installer stack).
      On each real instance, `migrate deploy` still runs at update time.
- [x] Installer proxy integration: snippet, report after every update, real `nginx -t`.
      Verified: 2026-12-09 (`bump-f06-proxy-lab.mjs` 8/8, installer suite 121/121).
- [ ] On the VPS:
  1. `sudo node games-proxy.mjs install`;
  2. add `include /etc/nginx/snippets/runly-games-ws-<prefix>.conf;` to the site's TLS server block;
  3. `nginx -t`;
  4. reload;
  5. `node games-proxy.mjs status` prints ok;
  6. `node games-proxy.mjs probe` prints 101.
- [ ] `node scripts/diagnose-games-ws.mjs --api https://<host>/api` prints `[ok]`.
- [ ] API environment:
  - `RUNLY_GAMES_REALTIME` on;
  - `RUNLY_APP_URL` set (allowed automatically as the origin);
  - `RUNLY_GAMES_BUMP_ACCESS=preview`;
  - `RUNLY_GAMES_PREVIEW_COMPANIES=<ids>`;
  - limits at the proposed values (§8);
  - a single API process.
- [ ] Each preview company admin picks the members in Bump > Ajustes. Leaderboards stay off unless the company wants
      them.
- [x] Maintenance: drain, refusal and resume, exercised through the real router.
      Verified: 2026-12-09 (integration lab and performance lab).
- [ ] Observability on the instance:
  - `GET /games/admin/status` (rooms, connections, loop utilization, draining, busy);
  - `[games]` log lines.
- [x] Smoke tests available: `diagnose-games-ws.mjs`, `games-proxy.mjs status|probe`, `verify-runly-bump-f05.mjs`
      against the instance's own E2E company.
- [x] Selective E2E cleanup validated: refusal of a non-E2E company, dry run, apply scope, untouched users,
      memberships, other notifications and preferences, and the other company.
      Verified: 2026-12-09 (integration lab, 4 checks).
- [ ] Dry run on the development E2E company (2026-12-09, nothing deleted): 35 results, 1 settings row, 9 games
      notifications, 1 opt-in. Applying it is the owner's decision.
- [ ] Two people on two physical phones: invitation, match, reconnection, rematch.
- [ ] Rollback ready:
  - `RUNLY_GAMES_BUMP_ACCESS=off` (instant);
  - `RUNLY_GAMES_REALTIME=off` (no socket at all);
  - the previous image (the columns stay, harmless);
  - removing the proxy include.

## 10. Tests run

| Suite | Result |
|---|---|
| Games unit tests (client and API) | 40/40 |
| Installer suite | 121/121 |
| `bump-f06-socket-stress.mjs` | 14/14 |
| F04 phone pair | 8/8 runs in the last batch (10 of 13 runs in the two earlier batches; the 3 failures were the harness message, §4) |
| `bump-f06-proxy-lab.mjs` | 8/8 |
| `bump-f06-migrations-lab.mjs` | 21/21 |
| `bump-f06-integration-lab.mjs` | 48/48 |
| `bump-f06-perf.mjs` | 5/5 |
| `bump-f06-capture.mjs` | 118 captures, none missed |

## 11. Defects

| Defect | Status |
|---|---|
| F05 socket races | fixed, with tests |
| Ticket limit lockout | fixed |
| Stale "1 pts" | fixed |
| Probe classification of 401 | fixed |
| Installer manifest version reuse | bumped |
| Lab-only bugs (invalid rounds value, ERP outlier sampling, guard timing) | fixed in the labs |

No open product defect from F06's own tests.

## 12. Limitations

- **No physical-device test.** Mobile is not certified; every phone result is Chromium or WebKit emulation.
- Performance was measured on a Docker Desktop core on this machine, not on a real small VPS. The ERP stand-in is
  synthetic.
- The proxy install's `systemctl reload` was not run on a real host. No real server was touched.
- Company change and suspend/resume have no dedicated browser test; they are covered by code and existing paths.
- The membership re-check takes up to 60 s to drop a revoked person (measured 38 s).
- Leaderboard periods use UTC boundaries (from F05).
- Visual foundations (F06-G) are proposed, not built. They await the owner's review of the inventory.
- Docker Desktop was started for the disposable containers. That also auto-restarted two existing containers on this
  machine (a Collabora dev container and a buildx builder). They were not touched otherwise.

## 13. Verdict

**Technically ready for a controlled Founder Preview once the owner approves and a VPS is prepared**: migrations,
proxy and installer, access, maintenance, cleanup and capacity are verified in disposable labs. Not yet ready
otherwise:
- physical two-phone QA is pending;
- the proxy steps must be applied on each VPS;
- the visual premium work awaits the owner's choices on the inventory.

Founder Preview remains off.
