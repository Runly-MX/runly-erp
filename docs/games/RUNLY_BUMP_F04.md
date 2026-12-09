# Runly Bump F04: authoritative multiplayer (Último en pie online)

Status: implementation closed 2026-12-09, unpushed. Spec
`docs/superpowers/specs/2026-12-09-runly-bump-f04-authoritative-multiplayer-design.md`, plan
`docs/superpowers/plans/2026-12-09-runly-bump-f04-authoritative-multiplayer.md` (both `d04ee89e5`). The game stays behind
the labs flag. Single player stays offline and unchanged. No push, publication or deploy was done.

Decisions approved by the owner on 2026-12-09 (spec §2):

| Item | Decision |
|---|---|
| P4 who can play | Every active member of the company; a company admin can switch online play off ("Miembros + interruptor") |
| P6 / P8 | Approved as written in the spec (server-authoritative at 60 Hz, private rooms of up to 8, bots on the server) |
| P7 results | Stored as history only, no ranking |
| Disconnect | Inert body for 20 s, then forfeit; leaving on purpose forfeits at once |

## 1. Commits

| Commit | Subphase | Content |
|---|---|---|
| `d04ee89e5` | docs | Spec and plan |
| `108986c3f` | F04-A | Shared net layer in `apps/shared/games/bump/net/`: protocol `bump-net/1`, wire codec (keyframe + deltas), client sync (prediction, reconciliation, interpolation); `forfeit` in the mode |
| `877a850fe` | F04-B | Games server in `apps/api/src/games/`: signed single-use tickets, `ws` transport on the API's HTTP server, limits, room registry, 60 Hz session; 6 negative/integration tests |
| `3318a5bdc` | F04-C | API integration: rooms, tickets, invitations (notification + link), company switch, match history; migration `20270210000000_games_match_results` |
| `106b2d7f9` | F04-D | Client: SDK `games` domain, connection with reconnection, online session, lobby, invitations, online match and results; Playwright verification |
| `800142d3a` | F04-E | Network lab `scripts/bump-f04-netlab.mjs`, results `.artifacts/bump-f04/netlab.json`; corrections no longer count round-start placement or falls |
| (this commit) | F04-E | Regression script update, this report |

## 2. What exists

- **Server** (`apps/api/src/games/`): `ws` in `noServer` mode on the API's own HTTP server, path `/games/ws`. The first
  frame is `{t:"auth",p:1,ticket}` (the ticket never travels in a URL). Tickets are HMAC-SHA256 with a per-process
  random key, 30 s TTL and single use; they name the user, company and room. Origin allowlist, TLS required in
  production (`x-forwarded-proto`), 1 KB frame cap, token buckets (40 msg/s, 4 KB/s; 10 strikes close with 4008),
  5 s auth timeout, ping 10 s / dead 25 s, at most 2 sockets per user, 60 rooms per process, 20 per company.
- **Session**: the F03 mode and bots run unchanged at 60 Hz with a drift-compensated clock (at most 5 catch-up ticks).
  Inputs queue per slot (max 8, one consumed per tick, zeroed after 250 ms without frames). A snapshot goes out every
  3 ticks (20 Hz): a keyframe, then deltas against the previous message on the same socket. A socket with a backlog
  skips deltas and gets a fresh keyframe; a hard buffer overflow closes it with 4009. No database access per input or
  tick: the only write is the result, once, at match end (`createMany skipDuplicates` on `matchKey`).
- **Rooms**: private, by 6-character code, up to 8 participants (people + server bots), one live room per owner,
  character choice, ready, start by the host, rematch (back to the lobby), leave, host promotion. A lobby member who
  disconnects is dropped after 60 s; an idle lobby closes after 10 min; an ended room is kept 5 min. Membership is
  re-checked every 60 s; switching the company switch off closes its rooms (4423).
- **API**: `GET /games/bump/net-check`, `POST /games/bump/rooms`, `POST /games/bump/rooms/:code/ticket`,
  `POST /games/bump/rooms/:code/invite` (notification `games.bump.invite`, link `/app/home?juego=bump&sala=CODE`, up to
  7 active members), `GET/PUT /games/bump/settings` (PUT needs `company.profile.update`), `GET /games/bump/history`
  (the caller's own matches). Rate limits: 60 tickets/min (20 until F06-B, which locked out a phone reconnecting on a bad network) and 6 rooms/min per user.
- **Client** (`apps/desktop/src/games/bump/online/`): "Jugar en línea" in setup; create a room or join by code; lobby
  with members, character, host settings (bots, level, rounds), invitations, ready and start. The match uses prediction
  for the own Bumpy (unacknowledged inputs replayed; correction blended out over 100 ms, snap above 1.5 units) and
  interpolation 6 ticks back for everyone else. Connection chip (ok / reconnecting / lost) with Spanish reasons for every
  close code. Silence for 6 s triggers a reconnect; retries with backoff inside a 25 s window; final codes stop
  retrying. No pause online (hiding the tab only lowers work). Results come from the server; buttons arm after 0.9 s so
  a held key cannot press them.
- **Persistence** (`GameMatchResult`, `GameCompanySettings`): match key, seed, participants, standings, input and final
  hashes, timestamps. RLS on, no grants to PUBLIC / anon / authenticated (the API is the only reader). History only.

## 3. Tests

- `node --test apps/shared/games/bump/__tests__/*.test.js`: 35/35 (includes 6 net tests: codec round trip and size,
  forfeit, prediction and reconciliation against a server run, interpolation).
- `node --test apps/api/src/games/__tests__/games-server.test.js`: 6/6. Origin refused; forged, reused, expired and
  cross-company tickets; auth timeout; flood, oversized, binary and junk frames; a full match with the same results on
  both clients, stored once, room released; grace and reconnect, forfeit after the grace, company switch -> 4423; slow
  socket resynced by keyframe.
- API smoke on a private API (port 4090): 15/15, including 401 without a session, 403 for a foreign origin, 404 for a
  room of another company, switch off closing rooms with 4423 and refusing new ones with 403, and a real match stored
  and listed in history.

## 4. Network lab

`node --expose-gc scripts/bump-f04-netlab.mjs` (`--quick` for a short pass). The games server runs in process; each
client is the real browser code (connection, online session, sync) on Node, behind its own TCP proxy with one ordered
queue per direction (one-way delay, jitter, stalls, cuts, downstream throttle). Bots play Hard, matches are first to 3,
20 s windows. Results: `.artifacts/bump-f04/netlab.json` (Node 22.23.3, Windows 11 x64, 2026-12-09).

| Scenario | Tick p50 / p99 / max ms | Sim clock | Down / up KB/s per client | Delta mean / max B | Replay mean / max ticks | Corrections/s, mean / max units |
|---|---|---|---|---|---|---|
| RTT 20 ms, 4 people + 4 bots | 0.05 / 0.45 / 0.56 | 0.999 | 3.2 / 0.4 | 429 / 1153 | 5.4 / 9 | 0.4, 0.03 / 0.36 |
| RTT 50 | 0.04 / 0.42 / 0.71 | 0.999 | 3.4 / 0.4 | 457 / 1167 | 7.2 / 9 | 0.6, 0.04 / 0.43 |
| RTT 100 | 0.04 / 0.47 / 0.70 | 1.001 | 3.2 / 0.4 | 426 / 1201 | 11.3 / 13 | 0.2, 0.10 / 0.86 |
| RTT 150 | 0.04 / 0.40 / 0.54 | 0.999 | 3.3 / 0.4 | 441 / 1209 | 13.7 / 15 | 0.6, 0.11 / 1.18 |
| RTT 250 | 0.05 / 0.43 / 0.54 | 0.999 | 3.3 / 0.4 | 443 / 1096 | 20.8 / 25 | 0.3, 0.16 / 0.86 |
| 2 people, 100 ms | 0.02 / 0.26 / 0.51 | 1.000 | 1.0 / 0.4 | 119 / 694 | 10.6 / 14 | 0, 0.006 / 0.006 |
| 2 people + 6 bots | 0.03 / 0.40 / 0.48 | 1.000 | 3.4 / 0.4 | 454 / 1193 | 11.1 / 13 | 0.3, 0.03 / 0.12 |
| 8 people | 0.03 / 0.42 / 0.49 | 1.000 | 2.8 / 0.4 | 367 / 1248 | 10.3 / 15 | 0.2, 0.13 / 0.95 |
| 400 ms stall every 4 s (one client) | 0.03 / 0.37 / 0.43 | 0.999 | 2.6 / 0.4 | 325 / 850 | 12.1 / 40 | 0.4, 0.11 / 0.86 |
| Duplicated (25%) and replayed inputs | 0.03 / 0.28 / 0.33 | 1.001 | 2.9 / 0.4-0.5 | 367 / 1182 | 7.2 / 11 | 0.5, 0.04 / 0.63 |
| Hard cut + reconnect | 0.02 / 0.35 / 0.52 | 1.000 | 2.5 / 0.4 | 306 / 808 | 10.9 / 15 | 0.4, 0.14 / 0.81 |
| Slow client, 3 KB/s down | 0.03 / 0.37 / 0.60 | 1.000 | 2.6 / 0.4 | 332 / 1069 | 26 / 112 | 0, 0.25 / 0.71 |

Keyframes are about 3.0-3.6 KB (one per client per connection). All clients ended open with no reconnects, except the
cut client, which reconnected once and got its slot back (`resumedOk: true`). In every scenario, clients on the same
server tick held identical server state. No correction ever snapped (> 1.5 units).

| Capacity (2 people + 6 bots per room, 12 s) | Tick p99 (median room) | Sim clock (worst room) | Process CPU ms/s | Heap per room |
|---|---|---|---|---|
| 10 rooms | 0.21 ms | 1.001 | 189 | 312 KB |
| 25 rooms | 0.17 ms | 1.001 | 379 | 203 KB |
| 50 rooms | 0.13 ms | 0.998 | 822 | 168 KB |

ERP isolation: 10 rooms while a client hammers a JSON endpoint in the same process: ERP p50 / p99 1.4 / 2.8 ms with
games (8279 requests) against 1.2 / 2.2 ms alone; tick p99 0.23 ms, sim clock 1.000, no skipped ticks. After everything
closes: 0 rooms, 0 connections.

How to read it:

- **Loss vs retransmission vs head-of-line blocking.** WebSocket runs on TCP, so a lost packet is never seen as a loss:
  TCP retransmits it and everything behind it waits (head-of-line blocking). The lab models this as the stall scenario
  (a 400 ms freeze, then a burst). The server keeps simulating, so the frozen client's inputs arrive late: 73 inputs were
  dropped from the 8-frame queue and 38 ticks ran without a frame (the Bumpy coasts), and the client replays up to 40
  ticks once the burst lands. Nobody else is affected. Duplicated and replayed input messages are ignored by sequence
  number; sending every message twice (60 msg/s) is over the 40 msg/s limit and the server closes that client with 4008
  (unit test).
- **Slow client.** At 3 KB/s the ~2.6 KB/s stream still fits, so that client just lags (replay up to 112 ticks, about
  1.9 s) without disturbing the room. The skip-deltas + keyframe path for a socket that cannot keep up is covered by the
  unit test.
- **Max lateness 16.7 ms** in every row is Windows timer granularity (one 60 Hz tick). It is absorbed by the catch-up:
  no tick was skipped and the sim clock stays at 1.000 ± 0.002.
- **CPU** is the whole process, including the lab's own clients and proxies (100 clients and 100 proxies at 50 rooms).
  The server share is the tick time: 50 rooms × 60 ticks × ~0.05 ms ≈ 150 ms/s.
- **Memory**: about 170-310 KB per live room. After closing, the heap was 23 MB above the start, with 0 rooms and
  0 connections left. That is module code, JIT and caches loaded during the run, not live rooms (it does not grow with
  the number of rooms run).
- **Bandwidth**: `perMessageDeflate` (windowBits 11, memLevel 4) is on; raw JSON deltas for 8 players measured
  12.4 KB/s against 4.6 KB/s compressed in F04-B.

## 5. Browser verification (Playwright)

`scripts/verify-runly-bump-f04.mjs` against a private API (4090) and `vite preview` (5290), two real users of the E2E
company in independent browsers:

- **Desktop pair**: Chromium host and Firefox guest arriving through the invitation link. Lobby, characters, ready,
  start, full match with server bots, the same final standings in both browsers, result stored once, rematch back to the
  lobby, leave.
- **Phone pair**: WebKit iPhone 13 landscape host and Chromium Pixel 7 guest. The guest first opens a link with a bogus
  code (error shown), then joins by typing the code. Mid-match the guest's WebSocket is cut (`routeWebSocket`): the chip
  shows the reconnecting state, the guest gets its slot back inside the grace, and the match ends normally.

Results: desktop 16/16, phones 20/20. Screenshots: `.e2e/shots/runly-bump-f04/`. Runly start requests no Bump file in
either pair.

Regressions: `scripts/verify-runly-bump-f03.mjs` (single player, 13 cases: desktop, Pixel 7, iPhone 13, 2/4/8
participants) and `scripts/verify-runly-bump-lab.mjs` (F02 lab, Orbit, Saltos); results in §8. The F03 check "results
focus Revancha" now waits for the 0.9 s button arming added in F04-D.

## 6. Configuration, update and rollback

Environment (API):

| Variable | Default | Meaning |
|---|---|---|
| `RUNLY_GAMES_REALTIME` | on | `off` removes the WebSocket endpoint and room creation; single player keeps working |
| `GAMES_WS_ALLOWED_ORIGINS` | (empty) | Extra allowed origins, comma separated. `RUNLY_APP_URL` and `PUBLIC_APP_URL` are always allowed |

The API's public reverse proxy must forward the WebSocket upgrade for `/games/ws`. Example for a host nginx in front of
the API (the API domain's proxy is outside this repository):

```nginx
location /games/ws {
    proxy_pass http://127.0.0.1:4010;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 75s;
    proxy_send_timeout 75s;
    proxy_buffering off;
}
```

`proxy_read_timeout` must stay above 25 s (server ping every 10 s); 60 s or more is recommended. If the upgrade is not
forwarded, `GET /games/bump/net-check` and the client's first connection report "El proxy no permite WebSocket".

Update: apply migration `20270210000000_games_match_results` (it only adds two tables), deploy API and web, add the
nginx block, reload nginx. Rooms live in API memory, so restarting the API ends the matches in progress (clients show
the room as closed).

Rollback: set `RUNLY_GAMES_REALTIME=off` and restart the API; room creation answers 503 "El multijugador no está
disponible en esta instancia." and the client shows that message. The two tables can stay; dropping them needs a new forward migration.

## 7. Threat model, summary

Spec §9 lists each threat. Every one has a test or a limit: forged, expired, reused or cross-company tickets
(rejected); foreign origin (403 before the upgrade); plain HTTP in production (refused); floods and oversized frames
(buckets, 1 KB cap, close 4008); slow readers (skip + keyframe, close 4009); room code guessing (codes only work inside
the caller's company, ticket rate limit); impersonation (identity from the ticket, never from messages); leaving
membership or the switch turned off (re-check every 60 s, close 4423); resource exhaustion (room and socket caps, idle
expiry). Tickets, tokens and credentials are never logged; the only games log line carries a room code and an error
code.

## 8. Exit criteria

| Criterion | State |
|---|---|
| Server-authoritative, F02/F03 sim, mode and bots unchanged | Met (same modules imported by the API; F03 hashes unchanged) |
| `ws` in the API, versioned protocol, 60 Hz sim / 20 Hz snapshots | Met |
| Validated and sequenced inputs; prediction, reconciliation, interpolation | Met (unit + lab) |
| Rooms in memory, private, up to 8, bots on the server, ready, rematch, leave | Met (unit + browser) |
| Idempotent result persistence; no DB per input or tick | Met (unit: stored once; lab: 0 writes) |
| No Supabase Realtime for movement | Met |
| Tickets, origin, WSS, limits, backpressure, isolation, negative tests | Met (6 server tests + API smoke) |
| Reconnection within the grace, forfeit after, no pause online | Met (unit + lab + browser cut) |
| Lab: latency 20-250 ms, jitter, stalls, duplicates, slow client, multiple rooms, ERP isolation | Met (§4) |
| Chromium, Firefox and WebKit in the same room | Met (two pairs, §5) |
| No Bump preload at Runly start; no regressions in single player, Saltos, Orbit | Met (results below) |
| Physical phone certification | **Not done: needs the owner's physical Android and iPhone** |

Results on 2026-12-09, against the final web build:

- `verify-runly-bump-f04.mjs`, both pairs in one run: **36/36**.
- `verify-runly-bump-f03.mjs`: 347/349 on the first full run. The 2 failures were the old "results focus Revancha"
  check in the two WebKit landscape cases: it read focus at a fixed 0.9 s, before the buttons armed. After the check was
  fixed to wait for the arming, re-running those cases gave **81/81**.
- `verify-runly-bump-lab.mjs` (F02 lab, Orbit, Saltos): **139/139**.
- Unit tests: shared Bump 35/35, games server 6/6.

## 9. Risks and limitations

- **One process.** Rooms live in one API process. Restarting it ends the matches in progress, and the API cannot scale
  horizontally for games without sticky routing per room (not built).
- **Proxy.** Production needs the `/games/ws` upgrade block (§6). Without it, online play reports the problem and
  single player still works.
- **Lab numbers** come from Windows with in-process clients. Timer granularity (16.7 ms) and shared CPU make them
  conservative; they are not a server benchmark.
- **The second test user has no MirAI permission**, so it cannot open `/jugar`. It reaches the game through the
  invitation link, which is the intended flow for guests. Requiring MirAI to open the catalog is pre-existing behaviour.
- **Cross-company isolation** was tested with tickets and rooms of another company (unit tests and API smoke with the
  same user under another membership), not with a user who belongs only to a different company.
- **An invitation received while Bump is already open** is not picked up until the game is reopened.
- **Physical phones**: no mobile certification is claimed; Playwright emulation only.
- **Test data left on the dev database**: user "Bump Prueba 2" in the E2E company, the E2E company's
  `game_company_settings` row (switch on) and the match results stored by the browser and smoke runs (the lab stores
none).

## 10. Open items

- Physical phone test with two owners' devices on mobile data (latency, reconnection when switching networks).
- Deploy: migration, nginx block, then a two-person test on the real domain.
- Out of scope, untouched: public matchmaking, ranking, spectators, other modes, new characters.
