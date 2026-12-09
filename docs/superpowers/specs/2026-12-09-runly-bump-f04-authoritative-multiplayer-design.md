# Runly Bump F04 — Authoritative multiplayer realtime (design)

Status: approved for implementation 2026-12-09 (owner decisions below). Base: F01 §5 (`docs/games/RUNLY_BUMP_F01.md`),
F02 engine, F03 mode and bots (`docs/games/RUNLY_BUMP_F03.md`). Bump stays behind the Labs flag. No push, publication
or deployment in this phase.

## 1. Goal

Complete Último en pie (Last Bump Standing) matches in real time between authorized users of the same company, with
the server as the only authority, reusing the F02 sim, the F03 mode and the F03 bots without changes to their rules.
Single-player keeps working offline exactly as in F03.

## 2. Pending decisions resolved

Text copied from F01 §8; the resolution is the owner's answer of 2026-12-09.

| # | F01 decision | F01 recommendation | Resolution |
|---|---|---|---|
| P4 | Permission model | Bump available to every active member like the other games; a company-level switch to disable multiplayer | **Approved.** Every active member of the company can create and join rooms. A company admin (`company.profile.update`, or company admin role) can turn multiplayer off for the company; turning it off closes that company's live rooms at once and refuses new tickets. Default: on. |
| P6 | Disconnected player in cooperative modes | Bot takes over after the grace period | **Approved for cooperative modes (F06).** Not used in F04: Último en pie is competitive, see §7. |
| P7 | Do multiplayer results feed any ranking/leaderboard | Not in v1; store server results for history only | **Approved.** One row per finished match, written once by the server, idempotent. No ranking, no leaderboard, no client-written results. |
| P8 | Where the archival packs (151 MB + 23 MB) live | Outside Git; owner's archive storage | **Approved.** Packs stay out of Git; F04 adds no art. |

Additional decision approved the same day (not covered by F01): **disconnect in Último en pie = inert body 20 s**. The
Bumpy stays on the island with zero input (it can be pushed off) for 20 s. Reconnecting with a new ticket resumes
control with a full snapshot. After 20 s it is eliminated for the round and is out of the rest of the match. A
voluntary leave eliminates at once.

Alternatives that were considered and rejected for that rule: removing the body at once (disconnects would deny
opponents a knock-out), and a bot substitute (a stronger bot could make disconnecting an advantage).

## 3. Architecture

```
apps/shared/games/bump/            pure sim, mode, bots (F02/F03) + net/ (protocol, codec, sync helpers)
apps/api/src/games/core/           generic Runly Games realtime layer (no Bump rules)
  tickets.js      signed single-use connection tickets
  rooms.js        room registry, capacity, lifecycle timers, company index
  transport.js    ws server on the API HTTP server (upgrade on /games/ws), auth handshake, limits, heartbeat
  limits.js       per-socket token buckets, size and structure checks
apps/api/src/games/bump/           Bump session: 60 Hz loop, inputs, server bots, snapshots, results
apps/api/src/routes/games-routes.js REST: rooms, tickets, invitations, settings, history
apps/desktop/src/games/bump/online/ client: connection, prediction, lobby, online match
```

- **Transport.** `ws` is a direct dependency of `apps/api` (already pinned to 8.23.0 by the root override). It attaches
  to the existing `@hono/node-server` HTTP server through the `upgrade` event, path `/games/ws`, `noServer` mode,
  `perMessageDeflate` off by default (enabled only if measurements need it). The whole layer lives in
  `apps/api/src/games/` and receives `{ prisma, server, notify, log }`, so it can move to its own process later without
  touching the ERP. `RUNLY_GAMES_REALTIME=off` disables the upgrade handler and the routes (rollback switch).
- **Authority.** Clients send inputs only. The server steps `stepMatch` at 60 Hz with a drift-compensated loop and sends
  a snapshot every 3 ticks (20 Hz). Bots run on the server through `createBotSquad(...).drive(st, setInput)`, the same
  code and inputs as offline. Nothing the client sends about positions, velocities, hits, eliminations, scores or results
  is read.
- **Memory only for live state.** Rooms, sessions and ticket nonces live in the API process. No DB query per input or per
  tick. DB access: ticket issue (membership and the company switch), one membership re-check per connected user per
  minute, one insert per finished match.
- **Supabase Realtime** is not used for movement or physics. Invitations use the existing notification service
  (`notificationService.publish`, in-app channel) with a link that opens the room.
- **Not generic on purpose.** The generic layer knows rooms, members, tickets, sockets and limits. Bump rules (slots,
  characters, bots, phases, results) stay in `games/bump/`. Saltos and Orbit are not migrated.

## 4. Protocol `bump-net/1`

JSON text frames. Every message is an object with a short type `t`. The protocol version is checked in the handshake;
a mismatch closes with code 4400.

### 4.1 Handshake

1. Client gets a ticket over REST (`POST /games/bump/rooms/:code/ticket`), opens `wss://<api>/games/ws`.
2. First frame within 5 s: `{ t: "auth", p: 1, ticket }`. The ticket never goes in the URL (proxies log URLs).
3. Server answers `{ t: "welcome", p: 1, room, you: { userId, slot|null }, serverTime }` and the room state.

### 4.2 Client to server

| t | Fields | Rules |
|---|---|---|
| `i` | `s` first seq, `f` flat array `[mx, my, buttons, ...]` (1-4 frames) | Integers only; `mx,my` in [-127,127], vector clamped to the stick circle by `normalizeInput`; unknown button bits dropped; seq must increase; duplicates and old seq ignored; only during `playing` for an owned, non-eliminated slot |
| `pick` | `characterId` | Lobby only; must be one of the five ids |
| `ready` | `on` | Lobby only |
| `bots` | `count`, `level` | Host only, lobby only; humans + bots ≤ 8 |
| `start` | — | Host only; ≥ 2 participants, every connected human ready |
| `rematch` | — | After `matchEnd`; host starts the rematch when ready |
| `leave` | — | Leaves the room; during a match = forfeit (§7) |
| `ping` | `c` client time | Answered with `pong` (RTT and clock offset) |

### 4.3 Server to client

| t | Content |
|---|---|
| `room` | Lobby state: code, host, members (userId, display name, characterId, ready, connected, slot), bots, limits, phase |
| `key` | Keyframe: the full F03 snapshot (`snapshot(st)`, v2) plus a leaf table id. Sent on join, reconnect, round start and after a skipped delta |
| `d` | Delta: `[tick, [[leafIndex, value], ...], events]` against the previous snapshot sent on this socket. WebSocket is ordered and reliable, so a delta always applies to the previous message |
| `result` | Final standings, rounds, `matchKey` (after the result is stored) |
| `bye` | Reason code before a server-side close |
| `pong` | `c` echo, `s` server time |

Floats are rounded to 1e-4 on the wire (keyframes and deltas). The client's server-state copy is therefore exact to the
wire, not to the server; prediction absorbs the difference (§5). Each player's `lastSeq` inside the snapshot is the
input acknowledgement used for reconciliation.

If measured bandwidth exceeds the F01 budget (≤ 8 KB/s down, ≤ 3 KB/s up per player) the next step is
`perMessageDeflate` with a small window, then a binary codec. The decision is taken from the lab numbers (§10) and
recorded in the report.

## 5. Client sync

- **Own player: prediction and reconciliation.** Local fixed step at 60 Hz; each tick produces input seq `n` (sent in
  batches of 2, 30 messages/s) and steps a predicted world. On every server snapshot: restore it, replay own inputs with
  seq > ack using the last known inputs of the other players, keep the replayed world. The visible position of the own
  body carries a correction offset that decays over ~100 ms, so corrections never jump. Frequency and size of
  corrections are measured.
- **Remote players: interpolation.** Rendered ~100 ms behind the newest snapshot, linearly between the two snapshots
  around the render time; state, action and pose from the older one.
- **Server input queue.** Up to 8 pending frames per player (beyond that the oldest are dropped and counted). Each tick
  consumes one frame; an empty queue repeats the last frame, and after 250 ms without frames the input becomes zero
  (inert).
- **Separation.** Sim (`apps/shared`), transport (`online/connection.js`), sync (`apps/shared/games/bump/net/`), renderer
  (unchanged pure reader of a state object) stay separate. The renderer receives a composed state: predicted world with
  remote players replaced by their interpolated values.
- **Focus loss online does not pause.** When the page is hidden the client stops sending and the server makes the body
  inert after 250 ms; on return the client drops its prediction and resumes from the newest snapshot. The connection
  chip shows `Conectado`, `Reconectando`, `Sin conexión` or `Sala cerrada`.

## 6. Rooms

- Private: a room is reached only through its 8-character code (shown to the host) or an invitation. No public list,
  no matchmaking, no cross-company access: a room belongs to the company of its creator and only active members of that
  company receive tickets for it.
- Capacity 2-8 participants, humans and server bots mixed, bot level easy/normal/hard. Repeated characters are allowed;
  identity is the slot id plus the member name and the F03 identity badges.
- Lobby: choose character, ready, host sets bots and rounds (2 or 3 to win), host starts. Results per round and per match,
  rematch (same room, same members, new seed), leave.
- Host loss: in the lobby the earliest-joined connected human becomes host. During a match the host has no special
  power, so nothing changes; promotion happens at the end.
- Expiry: lobby with no activity 10 min; room with no connected human 60 s (lobby) or after the grace periods (match);
  finished room 5 min for rematch. Expired rooms free every timer, socket and buffer.

## 7. Connection and lifecycle rules

| Situation | Rule |
|---|---|
| Temporary disconnect (match) | Body stays, input zero, 20 s grace. Reconnect with a new ticket within 20 s: full keyframe, control resumes |
| Grace expired | Eliminated for the round, forfeited for the rest of the match (mode `forfeit`) |
| Voluntary leave during a match | Immediate forfeit |
| Disconnect in the lobby | Member kept 60 s as `desconectado`, then removed |
| Host loss | Lobby: promote the earliest connected human. Match: no effect until the end |
| Every human gone | Match is abandoned after the grace periods; no result row; room destroyed |
| Match end | Result computed by the server, stored once (`matchKey` unique), `result` sent to everyone |
| Server restart | Live rooms are lost (v1 limitation, F01 R8). Clients see `Sala cerrada`; a ticket request answers 404 |
| Focus loss or device suspension | No pause. Inert after 250 ms without inputs; a suspended socket becomes a disconnect after the heartbeat timeout (25 s), then the 20 s rule applies |
| Access removed | Membership re-check every 60 s and at every ticket; disabling multiplayer for the company closes its rooms at once |

Disconnecting is never an advantage: the body stays vulnerable during the grace, and a forfeit counts as eliminated
(last place in the round, no points).

## 8. Persistence (P7)

New table `GameMatchResult` (forward Prisma migration): `id` (DB `uuidv7()`), `companyId`, `game` (`bump`), `mode`,
`matchKey` (unique: room code + match index + process start), `seed` (bigint), `participants` (JSON: slot, userId or
null for bots, bot level, characterId, name), `standings` (JSON), `rounds`, `winnerUserId` (nullable), `inputHash`
(hash of the accepted input log), `finalHash` (`hashState` at match end), `startedAt`, `endedAt`, `createdAt`. Insert
with `ON CONFLICT (matchKey) DO NOTHING`. No update path.

New table `GameCompanySettings`: `companyId` (PK), `bumpMultiplayer` boolean default true, `updatedAt`, `updatedById`.

## 9. Threat model

| Threat | Control |
|---|---|
| Joining another company's room | Ticket issue checks active membership + company switch + room company; the socket's company comes only from the ticket |
| Stolen or replayed ticket | HMAC-SHA256 with a per-process random key, 30 s expiry, single-use nonce set, bound to user + company + room; never logged |
| Bearer token leak through the socket | The ws path accepts tickets only; tokens never travel on it |
| Cross-site socket (CSWSH) | `Origin` must be in the allowlist (`RUNLY_APP_URL`, `GAMES_WS_ALLOWED_ORIGINS`); missing or other origin → 403 before upgrade |
| Plain ws in production | In production the upgrade requires `X-Forwarded-Proto: https` from the proxy or a TLS socket |
| Forged state (positions, hits, results) | Server ignores everything except input frames and lobby commands; results only from the server sim |
| Input tampering (out of range, NaN, huge seq jumps, extra bits) | Integer checks, clamping, bit mask, seq monotonic, queue cap |
| Message flood or oversized frames | `maxPayload` 1 KiB; token bucket 40 msg/s and 4 KiB/s per socket; strikes → close 4008 |
| Resource exhaustion | Rooms ≤ 20 per company and ≤ 60 per process; 1 room hosted per user; 2 sockets per user; 8 participants per room; unauthenticated sockets closed after 5 s |
| Slow consumer | `bufferedAmount` > 64 KiB → deltas skipped, keyframe when drained; > 1 MiB → close 4009 |
| Dead sockets | ping every 10 s, terminate after 25 s without pong |
| Disconnect abuse | §7: inert body, forfeit after grace |
| Sensitive data in logs | Logs carry room code, company id hash, close codes and counters; never tickets, tokens or names |

## 10. Network lab and measurements

`scripts/bump-f04-netlab.mjs` runs the real games server in process on a private port with headless clients that use
the same client sync code. A TCP-level delay proxy adds latency (20, 50, 100, 150, 250 ms), jitter, stalls (interruption
with delayed delivery, which is what loss + retransmission looks like on an ordered reliable stream: head-of-line
blocking) and hard cuts. Scenarios: 2/4/8 humans, human/bot mixes, duplicated and delayed inputs, reconnects, slow
clients, several concurrent rooms, and an ERP load generator against the same process. Measured: tick duration, sim
clock drift, CPU and memory per room, bytes per client, snapshot sizes, reconciliation latency, correction frequency
and size, resources left after rooms close, capacity of the pilot.

## 11. Proxy and configuration

The API's public reverse proxy must forward the upgrade for `/games/ws` (documented host nginx block with `Upgrade`,
`Connection "upgrade"`, `proxy_read_timeout` ≥ 60 s). `GET /games/bump/net-check` plus the client's first connection
report a missing upgrade clearly (`El proxy no permite WebSocket`). Env: `RUNLY_GAMES_REALTIME` (on/off),
`GAMES_WS_ALLOWED_ORIGINS` (comma list), optional limits. Rollback: set `RUNLY_GAMES_REALTIME=off` (single player
unaffected); the migration only adds two tables.

## 12. Validation

Full matches between independent clients on the real server with identical results on every client; F03 rules reused
(same mode code, same bots); reconnection; no advantage from client tampering; company isolation; resources released on
room close; no Bump assets at Runly start; no regression in single player, Saltos, Orbit; network measurements; Chromium,
Firefox, WebKit, including independent browsers in the same room. Physical mobile certification stays pending.

## 13. Out of scope

Public matchmaking, cross-company or guest players, rankings, other modes, new characters, chat, spectators,
persistence of live rooms across restarts, a separate games process (upgrade path if measurements require).
