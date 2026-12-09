# Runly Bump F06: Premium Experience and Founder Preview release readiness (design)

Status: approved by the owner's F06 brief (2026-12-09). Founder Preview stays off. No push, publication or deploy.

## 0. Numbering against the roadmap

`docs/games/RUNLY_BUMP_F01.md` §9 defines **F06 "More modes and art"**: Survival Together, Bump Ball, Crystal Rescue,
production arena art/UI/audio and an art certification checklist. **F07 "Integration and release prep"** follows.

The brief forbids new modes and expansions, so the number stays F06 with this scope:

- **Kept from F06:** the art/UI/audio part, as an audit plus renderer foundations. The art certification checklist
  becomes the visual inventory and the pending-asset list (F06-A, F06-G). Signing it waits for the art team's assets.
- **Deferred:** the three modes leave F06. Where they go is the owner's call; nothing here assumes it.
- **Brought forward from F07:** installer/proxy integration, migration certification, release checklist and load limits
  (F06-C, D, F, H). Accessibility, the security review and mobile/browser certification remain F07.
  Mobile certification still needs physical devices.

Decisions the brief confirms:

- Leaderboards are off per company, with opt-in per person.
- Individual and competitive stats stay separate.
- Rooms count humans up to capacity, and bots fill the free places.
- The input queue stays as it is, favouring smoothness.
- Art RC2.1 is the official source. D4/D7/D8 stay accepted.

## 1. Sub-phases

| Id | Goal | Approach | Exit |
|---|---|---|---|
| F06-A | Visual and audiovisual inventory before any redesign | Real captures (Playwright, original sprites) of every screen and state the brief lists. Desktop 1280x800, phone portrait 390x844 and landscape 844x390; Runly light/dark where the shell shows. The lab forces the rare states (collapse, sudden death). Findings per screen. ZIP. List of assets that really need production | ZIP + `docs/games/RUNLY_BUMP_F06_VISUAL_AUDIT.md` |
| F06-B | Realtime stability | Deterministic tests of `connection.js` / `onlineSession.js` with a scripted fake socket and fake clock: close before auth, close during auth, fast screen change, repeated open/close, consecutive reconnects, suspend/resume, company change, revoked access, close while connecting. Invariants: no send on a non-open socket, one live socket, no timers or listeners left after dispose, no reconnect after a final close. Then N repetitions of the phone pair | Unit suite + repetition counts in the report |
| F06-C | Official proxy integration | The installer does not own the main site block (README "No cubierto"). It owns one snippet file the site includes. `games-proxy.mjs status/snippet/install/remove/probe` analyses the effective config, never edits the administrator's server block, runs `nginx -t` and restores on failure. Every install/update ends with a read-only report line | Unit tests; real `nginx -t` in a disposable container; manifest regenerated |
| F06-D | Migration certification | Disposable PostgreSQL (container, never a real database): `prisma migrate deploy` from empty; upgrade from the state before games (all migrations up to `20270209000000`, then deploy); re-run (idempotent); constraints, indexes, FK cascades; result integrity; operational rollback (old code against the new schema; dropping the columns) | Script output in the report |
| F06-E | Integration lab | A lab that boots the real games server and the HTTP routes over real sockets, using dedicated lab identities (no real users, no permission changes): 8 humans, 9th refused, mixes, invitations from several hosts, expiry, open-Bump delivery, host changes, reconnection, revocation, company isolation, drain with an owner identity, persisted results (repository double), leaderboard opt-in, cancelled matches, online off | `scripts/bump-f06-integration-lab.mjs` report |
| F06-F | Performance and ERP protection | Games server in a container with small-instance limits (1 CPU, 1 GiB), clients outside it. CPU and memory per room, API latency with and without games, event loop, tick p95/p99, bandwidth, reconnections, backpressure, overload guard firing, release of resources, drain. Measured values kept apart from proposed limits | Load report + proposed Founder Preview limits |
| F06-G | Premium foundations | Only after the inventory. Renderer and HUD improvements that do not touch physics or server authority: depth/shadows, impact feedback, round transitions, participant presentation, ability indicators, celebrations, reduced motion, contrast, player identification, HUD/controls fit. Audio engine with a voice cap and volume. Original art only | F03/F04/F05 regressions green; before/after captures |
| F06-H | Founder Preview readiness | Checklist update (migrations, proxy, installer, flags, limits, maintenance, observability, diagnostics, smoke, rollback, E2E cleanup). Dry-run results kept and every filter validated | `docs/games/RUNLY_BUMP_F06.md` |

## 2. Rules

- Single API process for the pilot; no cluster.
- Zero Bump asset requests at Runly start; lazy loading kept.
- Ports 4010/5173 and other agents' services are untouched. Private pair 4090/5290 and disposable containers only.
- No real users, memberships or data are changed or deleted. E2E cleanup runs only on an authorized E2E company, as a
  dry run unless the owner says otherwise.
- No paid AI, no new characters, arenas or placeholder art.
