# Runly Bump F05 — Social experience and Founder Preview readiness (design)

Status: authorized by the owner on 2026-12-09 ("Autorizamos comenzar la siguiente fase"). Base: F01-F04 reports in
`docs/games/`. Bump stays behind Labs. No push, publication, image, package or deployment in this phase.

## 0. Numbering against the official roadmap

F01 §9 names **F05 "Network certification"** (adverse network, 8 real clients, tick drift under API load, results with
replay hash), F06 "More modes and art" and F07 "Integration and release prep". This phase keeps the number F05 and:

- closes the F05 network certification items that F04 left open: tick drift under API load, eight clients and the
  replay hash were already measured in the F04 lab (`.artifacts/bump-f04/netlab.json`, tick p99 < 0.5 ms, so the
  "separate process" fallback of R4 is not triggered). This phase adds the remaining exit criterion: input-to-display
  latency at 150 ms RTT, measured in the lab;
- adds the social scope the owner asked for (menu, invitations, lobby, statistics);
- pulls forward from F07 only the security review and the rollout and rollback plan for a private preview. Publication
  and the mobile and browser certification stay in F07;
- leaves F06 untouched: no new modes, no new art, Art Pack RC2.1 frozen.

## 1. Closing audit of F04

### 1.1 Decisions P4, P6, P7, P8 (exact record)

The resolutions are in the F04 spec §2 (`docs/superpowers/specs/2026-12-09-runly-bump-f04-authoritative-multiplayer-design.md`,
commit `d04ee89e5`), approved by the owner on 2026-12-09 in four answers:

| # | Owner answer (2026-12-09) | Recorded resolution |
|---|---|---|
| P4 | "Miembros + interruptor" | Every active member can create and join rooms; a company admin (`company.profile.update`) can turn multiplayer off; off closes live rooms and refuses tickets. Default on |
| P6 | "Aprobar ambas" (P6 and P8 together) | Bot takes over after the grace period **in cooperative modes only (F06)**; not used in Último en pie |
| P7 | "Solo historial" | One row per finished match, server-written, idempotent; no ranking, no leaderboard |
| P8 | "Aprobar ambas" | Archival art packs stay outside Git; F04 adds no art |
| Disconnect rule (new) | "Cuerpo inerte 20 s" | Inert body 20 s, then elimination for the rest of the match; a voluntary leave eliminates at once |

**P7 changes in F05.** The F05 prompt asks for rankings that are "opcionales por empresa" with "participación
voluntaria". This document records that as a change to P7, ordered by the owner on 2026-12-09. Rankings are off by
default for every company, and each person starts outside them (opt-in).

### 1.2 Security and robustness review of F04

| Area | Finding | Action in F05 |
|---|---|---|
| Tickets | HMAC with a per-process key, 30 s TTL, single use; the used set is pruned every 10 s; never logged | None. Multi-replica fails closed (another process rejects the ticket) |
| Company isolation | Ticket, room and invitation lookups compare company; the history query filters by company and participant | Add invitation and stats paths to the negative tests |
| Revocation | The REST layer refuses new tickets at once; live sockets are re-checked every 60 s (connected members only) | Re-check also covers preview access. A disconnected member cannot come back because a new ticket needs REST. Documented window ≤ 60 s |
| Limits | maxRooms 60, 20 per company, 600 sockets, 2 per user: generous for a pilot VPS | Configurable through env, with conservative pilot defaults (§7) |
| ERP protection | Tick cost measured, but no guard when the process is overloaded | Event-loop delay guard refuses new rooms and starts (§7) |
| Reconnection | Grace 20 s, slot kept, keyframe on rejoin | None |
| Persistence | `createMany skipDuplicates` on `matchKey`; abandoned matches write nothing | Make "nothing for cancelled matches" explicit and tested (shutdown, abandon) |
| TLS behind proxies | `requireTls` trusts `X-Forwarded-Proto`. The official host block sets it to `https` for `/api/` | Document it; the diagnostic checks it end to end |
| Rematch | Any member's "Revancha" pulls the whole room back to the lobby, including people still reading results | Host-only rematch; guests mark "Listo para la revancha" |
| Invitations | Can be sent to a full room or one already playing; no per-recipient cooldown beyond the 5 s notification dedupe; not visible inside the game; no decline; not received while Bump is open | §3 |
| Production proxy | The official host nginx (`docs/DEPLOY_VPS_DEV.md`) forwards `/api/` without `Upgrade`: **online play cannot work on a VPS set up from the official guide** | §6 |

Six server tests are not a security certification. F05 adds negative tests for invitations, preview access, drain,
stats and leaderboards (API level), plus multi-client browser cases. A third-party review stays in F07.

## 2. Main experience

One full-screen game shell with a main menu and screens. All screens use Runly components (`Button`, `Dialog`,
`SegmentedControl`, `UserPickerItem`, `EmptyState`) and the Bump scene behind them. The Jelly Liquid characters appear as
the live portraits (`PoseCanvas`), never as generic avatars.

| Screen | Content |
|---|---|
| Menu | Logo and title, the five Bumpies; "Jugar solo", "Jugar con compañeros", "Estadísticas", "Ajustes", "Salir"; badge with pending invitations |
| Jugar solo | Existing setup (character, bots, difficulty, rounds); settings moved to "Ajustes" |
| Jugar con compañeros | Create a room; join by code; pending invitations (Unirse / Rechazar, room state); recent online matches |
| Lobby | §4 |
| Match, results | Existing; results show rounds won; rematch per §4 |
| Estadísticas | Personal online stats (server), solo vs bots on this device (local, labelled), leaderboard if the company enabled it, opt-in switch |
| Ajustes | Sound, quality, reduced motion, game help; for company admins: multiplayer switch, leaderboards switch, Founder Preview members |

The Bump shell is dark, as the arena is. Text and controls meet WCAG AA on it in both Runly themes, because the shell
does not follow the light theme (game surface). Runly dialogs opened from it follow the theme. Phone portrait and
landscape keep 44 px targets and no overflow.

## 3. Invitations

- **Source of truth: the room** (in memory, like rooms). `room.invites: userId -> { fromId, fromName, at, expiresAt,
  state: pending|declined }`. Lifetime: 15 min or the room's life, whichever ends first.
- **Delivery: existing notifications** (`notificationService.publish`, event `games.bump.invite`, in_app, link
  `/app/home?juego=bump&sala=CODE`, `sourceType: "games"`, `sourceId: CODE`, `dedupeKey` per room and recipient,
  `expiresAt`). Accepting or declining calls `markReadBySource`, so the bell clears.
- `POST /games/bump/rooms/:code/invite { userIds }`:
  - the inviter must be a member of that room in the active company, and the room must be in the lobby (not playing,
    not ended) with a free place;
  - each target must be an active member who can access Bump (preview rules, §10) and is not already in the room;
  - re-inviting the same person to the same room is ignored for 60 s;
  - at most 7 recipients per call, and 12 invitation calls per minute per inviter;
  - the reply lists invited, skipped and the reason for each.
- `GET /games/bump/invitations`: the caller's pending invitations in the active company, with the room state
  (`lobby`, `full`, `playing`, `ended`) and the inviter.
- `POST /games/bump/invitations/:code/decline`: marks the invitation declined and the notification read. The lobby
  shows the person as "Rechazó".
- Accepting = the existing ticket call. When an invitation existed, it is consumed and the notification marked read.
- **Bump closed**: the bell and the normal toast; clicking opens Bump on "Jugar con compañeros" with that invitation
  highlighted. It never joins without a press on "Unirse".
- **Bump open**: the global toast is suppressed for `games.bump.invite` while Bump is on screen. The game shows its own
  banner (Unirse / Rechazar / later). During a match the banner waits until the results. The game is never switched
  automatically.
- Unavailable room: "La sala ya no está disponible", "La sala está llena" or "La partida ya empezó"; the entry leaves
  the list.

## 4. Lobby

The server view gains `invites` (name, state), `capacity` (8), `maxBots` and `draining`. The client renders only that
view (no local composition):

- each member shows a portrait of the chosen character, name, host crown, ready state and connection (connected,
  reconnecting, disconnected);
- bot places appear as "Bot · Difícil" cards, and the count n/8 includes bots;
- the host changes bots (0..free places), difficulty and rounds; the room promotes a new host when the host leaves
  (existing);
- "Listo" for each person; the host's "Empezar" is enabled only when everyone is ready and connected and there are at
  least 2 participants;
- after a match, only the host's "Revancha" moves the room to the lobby. Guests can mark "Listo para la revancha",
  which carries over as ready. Anyone can leave;
- start, ready and rematch are refused while the server is draining or overloaded (§6, §7), and the reason is shown.

## 5. Statistics and leaderboards

Reuses `game_match_result` (generic `game` column), so there is no second store.

- **Personal (server)**: matches played, won, rounds won, forfeits, last 20 matches with co-players. From the
  caller's rows only.
- **Solo vs bots (device)**: the existing local record (played, won), labelled "En este dispositivo". It is never sent
  to the server or ranked, because the client controls it.
- **Leaderboards**: weekly, monthly and all-time, by matches won, then rounds won, then matches played. They count only
  server matches with at least 2 people. A forfeit counts as played, not won. Cancelled matches (shutdown, abandon,
  infrastructure) are never stored, so they never count. Only people who opted in appear. Windows run on UTC calendar
  boundaries (shortcut, documented).
- **Opt-in**: `UserPreference` key `games.leaderboard:<companyId>` (existing per-user store), default off.
- **Company switch**: `game_company_settings.leaderboards` (default false). Off hides the leaderboard and the opt-in.
- No prizes, coins or economy. Scores are always computed server-side from stored results.

## 6. Production, installer and maintenance

- **Path**: the socket stays on the API base URL (`<RUNLY_API_URL>/games/ws`, which is `https://erp.example.com/api/games/ws`
  in the official single-domain layout). It needs no new domain and works with custom website domains (they serve
  sites, not the app).
- **Responsible party**: the host nginx of each VPS, written by hand from `docs/DEPLOY_VPS_DEV.md` §6. The installer
  does not generate it (it only manages customer website domain blocks). F05 changes the official block: `map
  $http_upgrade $connection_upgrade` plus `Upgrade` and `Connection` in `location /api/`, keeping
  `proxy_read_timeout 120s`. It also adds a read-only diagnostic, `infra/installer/diagnose-games-ws.mjs --url <RUNLY_API_URL>`,
  that performs a real WebSocket upgrade and reports one of: "upgrade ok", "proxy strips Upgrade", "TLS missing",
  "origin not allowed" or "realtime off". `GET /games/bump/net-check` keeps the authenticated check.
- **Fresh and existing installs**: the same doc change and the diagnostic. Updating an existing VPS means adding the
  lines and running `nginx -t && systemctl reload nginx` (owner action; Claude never touches servers).
- **Disable**: `RUNLY_GAMES_REALTIME=off` (whole transport) or `RUNLY_GAMES_BUMP_ACCESS=off` (access).
- **Migration** `20270210000000_games_match_results`: additive (2 tables), no data dependency, sorts after every
  existing migration. Rollback is operational: the tables stay unused. F05 adds `20270211000000_games_social`
  (additive columns on `game_company_settings`).
- **Multiple replicas**: unsupported. A room lives in one process, and the ticket key is per process, so a second
  replica fails closed (ticket rejected, room "no existe"), never silently. Documented; the compose file runs one API.
- **Planned restart (drain)**: `PUT /games/admin/maintenance { draining }` (instance admin). While draining, no new
  rooms, starts or invitations, and lobbies show "Mantenimiento programado"; matches in progress finish.
  `GET /games/admin/status` reports rooms, matches in progress and sockets. Procedure: drain, wait until 0 matches in
  progress (at most about 10 min), update, and the new process starts undrained. On SIGTERM without a drain, matches
  close with 4410 "shutdown" and are not stored.

## 7. Performance guards

Kept: lazy assets, 0 Bump requests at Runly start, release on close, 60 Hz, versioned snapshots, renderer independent
of physics.

Pilot limits through env, with conservative defaults:

| Variable | Default | Ceiling used in the lab |
|---|---|---|
| `RUNLY_GAMES_MAX_ROOMS` | 20 | 50 (lab, dev machine) |
| `RUNLY_GAMES_ROOMS_PER_COMPANY` | 5 | 20 |
| `RUNLY_GAMES_MAX_SOCKETS` | 200 | 600 |

Reasoning: lab server cost is about 3 ms of CPU per room per second (0.05 ms × 60 ticks) on the dev machine. A small
VPS is assumed to be up to 5× slower: 20 rooms ≈ 0.3 of a core in the worst case, which leaves the ERP most of a core.
These are not guaranteed capacity; the lab script reruns on the target machine.

Overload guard: event-loop utilization (`performance.eventLoopUtilization`) over the last 10 s. Above 0.75, new rooms
and starts are refused. Utilization replaces a delay threshold because delay histograms read about 30 ms at idle on
Windows (timer granularity). Starts and rooms are refused ("Hay mucha carga ahora") until it recovers. Matches in progress continue.

## 8. Art and sound

RC2.1 is frozen; D4/D7/D8 stay accepted. No regeneration and no arena. Review of the synthesized audio integration
online (cues from server events) and a screenshot-based polish list in the report.

## 9. Validation

API tests: invitations (company, room state, cooldown, decline, expiry, full room), preview access matrix, drain,
overload refusal, stats and leaderboard (opt-in, company switch, ≥ 2 people, forfeit, no cancelled), revocation.

Browser (`scripts/verify-runly-bump-f05.mjs`, independent browsers, two E2E users):

- invitation with Bump closed (bell, link, the invitation highlighted, no auto join) and with Bump open (banner, no
  toast);
- accept, decline, expiry (short TTL by env in the private API), two simultaneous invitations;
- foreign company (the same user with another active company is refused);
- full room, host change, full match, reconnection, rematch (host-only);
- stats and history after the match, leaderboard opt-in, permission revoked (preview list), multiplayer switched off.

Regressions: F03 single player, F02 lab with Orbit and Saltos, F04 two-pair script, and Runly start without Bump
requests. Installer: the diagnostic against the private API (ok) and against a proxy without upgrade (detects it).

E2E data: `scripts/bump-e2e-cleanup.mjs`. It is a dry run by default. It lists games rows of the E2E company and the
test user created in F04. `--apply` deletes only the games rows of that company and disables the test user's
membership. It never touches another company or user.

Physical phones: pending until real evidence.

## 10. Founder Preview access

`RUNLY_GAMES_BUMP_ACCESS`:

- `labs`: any active member, client behind the Labs flag. Default outside production. This is the F04 behaviour.
- `preview`: only companies listed in `RUNLY_GAMES_PREVIEW_COMPANIES` (UUIDs, set by the instance operator). Inside
  them, company admins plus the members the admin picks (`game_company_settings.preview_user_ids`, at most 50).
- `off`: no online play.

**Default in production: `off`**, so nothing is activated until the operator chooses. The server enforces every gate
(rooms, tickets, invitations, stats, periodic re-check); the client only mirrors them. The catalog shows Bump when the
Labs flag is on, or when `GET /games/bump/access` says the person has preview access. That call is made only when the
catalog opens, never at Runly start. Removing someone from the list revokes a live socket within 60 s.

## 11. Out of scope

Public matchmaking, spectators, new modes, new characters or arenas, prizes or coins, paid AI, distributed rooms,
the company-wide activity feed (evaluated: personal history and leaderboards cover the need without exposing people who
did not opt in), automatic changes to host nginx.
