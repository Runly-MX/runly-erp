# Runly Bump F06: plan

Spec: `docs/superpowers/specs/2026-12-09-runly-bump-f06-premium-preview-design.md`. Commits are made per block,
on main, without push.

1. **Spec and plan** (this file).
2. **F06-C installer** (done first, independent):
   - `infra/installer/lib/games-proxy.mjs` (snippet, analysis, probe, report) and `infra/installer/games-proxy.mjs` (CLI).
   - Report hook in `setup-local.mjs` / `setup-external.mjs`.
   - Games variables, commented, in both `.env.*.example`.
   - `release-files.json` entries plus a version bump; `pnpm installer:manifest`.
   - Tests: `infra/installer/__tests__/games-proxy.test.js` and the whole installer suite.
3. **F06-B realtime:**
   - Scripted fake socket + clock tests for `connection.js` and `onlineSession.js` (scenarios in spec §1).
   - Fix what they expose.
   - Repeat the F04 phone pair N times on the private pair.
4. **F06-D migrations:**
   - Disposable PostgreSQL container.
   - Fresh deploy, upgrade from `20270209000000`, re-run.
   - Schema/constraint checks; old-code compatibility; rollback SQL.
   - Real `nginx -t` for the F06-C snippet in the same session.
5. **F06-E integration lab:** `scripts/bump-f06-integration-lab.mjs`, using the real games server + router over HTTP/WS
   with lab identities and in-memory doubles for the database parts.
6. **F06-F load:**
   - Containerized server with CPU/memory limits; host clients.
   - Measured table + proposed limits.
7. **F06-A inventory:**
   - Capture script over every state and three viewports, light/dark shell.
   - ZIP, visual audit document, asset list.
8. **F06-G foundations:** changes driven by the inventory; F03/F04/F05/lab regressions.
9. **F06-H and report:**
   - Checklist and E2E cleanup dry run with filter validation.
   - `docs/games/RUNLY_BUMP_F06.md`, `RUNLY_GAMES.md` reference, memory.
