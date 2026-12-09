# Runly Bump F04 implementation plan

Spec: `docs/superpowers/specs/2026-12-09-runly-bump-f04-authoritative-multiplayer-design.md`. Work on `main`, one commit
per subphase, no push, no publication. Private verification services only (API 4090, preview 5290). Each task lists
its exit check.

## F04-A Shared net layer (`apps/shared/games/bump/`)

1. `modes/last-bump-standing.js`: `forfeit(st, slot)` (eliminates now if alive, out in later rounds); state added only
   when used so F03 hashes and replays stay identical.
2. `net/protocol.js`: version, message types, limits, `parseClientMessage` (strict validation, returns null on any
   defect), close codes.
3. `net/codec.js`: wire rounding, leaf table, `encodeKey`, `diff`, `applyDelta`.
4. `net/sync.js`: client prediction (restore + replay unacked inputs), correction offset, interpolation buffer for remote
   players, composed render state.
   Exit: unit tests (forfeit, validation of malformed/hostile messages, codec round trip over a full match, prediction
   with no latency equals the server state, interpolation bounds); F02/F03 tests still pass.

## F04-B Games server (`apps/api/src/games/`)

5. `core/tickets.js`, `core/limits.js`, `core/rooms.js`, `core/transport.js` (ws `noServer`, origin, TLS rule, auth
   handshake, heartbeat, backpressure, close codes).
6. `bump/session.js`: 60 Hz drift-compensated loop, input queues, inert/grace/forfeit, server bots, keyframes and deltas,
   round and match flow, result callback, metrics counters.
7. `bump/room-handler.js`: lobby commands, host promotion, rematch, expiry.
   Exit: unit tests in process with real `ws` clients: handshake, bad tickets (expired, reused, other company, other
   room), origin, flood, oversized, slow consumer, grace and reconnect, full bot match ends with a result.

## F04-C API integration

8. `ws` direct dependency in `apps/api/package.json`.
9. Prisma migration: `GameMatchResult`, `GameCompanySettings` (check `prisma migrate status` and other sessions first).
10. `routes/games-routes.js`: create room, ticket, invite (notification service), settings get/put, history, net-check;
    wiring in `index.js` (router + `attachGamesServer(server)`), env switch.
    Exit: real boot on 4090, curl smoke (401/403/404 paths), negative tests across two companies.

## F04-D Client

11. `online/connection.js` (ticket, socket, reconnect with backoff, ping), `online/OnlineLobby.jsx`, online match path in
    `BumpGame.jsx` (no pause, connection chip, results from the server), invitation deep link.
    Exit: lint, `pnpm build:web`, manual run against 4090.

## F04-E Lab, browsers, closure

12. `scripts/bump-f04-netlab.mjs` (latency/jitter/stall/cut proxy, 2/4/8 clients, bots, duplicates, reconnects, slow
    clients, concurrent rooms, ERP load), JSON metrics in `.artifacts/bump-f04/`.
13. `scripts/verify-runly-bump-f04.mjs`: Chromium, Firefox, WebKit, independent browsers in one room, screenshots,
    result consistency, isolation; F03 script, lab script, Orbit, Saltos regressions.
14. Docs: configuration, proxy, update and rollback; report `docs/games/RUNLY_BUMP_F04.md`; memory; close the session file.
