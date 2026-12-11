# Runly Games F07-GX: games experience, navigation and multimode readiness

Status: closed 2026-12-10, local, unpushed. Founder Preview off. No push, publication or deploy.
Frozen candidate: tag `bump-last-standing-rc-75a0a24ca` (commit `75a0a24ca`), untouched. Everything below is newer than it.
Verification ran only on the disposable device lab (own Postgres/Supabase/API/web on 127.0.0.1, ports 5480-5483), after the
identity preflight; no request left the lab (guard violations: 0). 4010 and 5173 were not contacted. Results are browser
emulation (Chromium, Firefox, Playwright's Windows WebKit build): not real Safari, not physical phones.

## 0. Summary

| Area | Result |
|---|---|
| Identity | Catalog is "Runly Games" (page header, no MirAI branding). MirAI stays the mascot of Saltos and Orbit |
| Catalog | Responsive glass grid, sound in a header popover, no nested containers. 111/111 layout checks (7 widths, phone landscape, 3 engines, light and dark) |
| Routes | `/app/juegos` and `/app/juegos/{saltos,orbit,bump}` verified: direct, reload, back, forward, new tab, unknown id, denied, signed out, expired |
| AI independence | `/jugar` and Ctrl+K "Abrir Runly Games" open the catalog with MirAI off, 0 AI requests |
| Lifecycle | 15 open/close cycles: one instance, listeners and DOM back to baseline, one AudioContext total |
| Invitations | 21/21: toast outside Bump, banner inside the Bump menu, no duplicate, several at once, link, reload |
| 403 noise | Fixed at the source in separate commit `16b71d915` |
| Host decision | Keep overlays over a route (option A+), no rewrite; see section 7 |
| Multimode selector | Proposal only (section 11) |

## 1. Commits (all after the frozen candidate)

| SHA | What |
|---|---|
| `bc3899471` | Games opens without MirAI (F07-PRE) |
| `4a2e59309` | Own URLs and routed catalog (F07-PRE follow-up) |
| `16b71d915` | Background polls wait for a known permission (403 fix, independent) |
| `0cf9cbdef` | Runly Games identity, glass catalog, route guards, Bump presence store |
| `3ed1e8ad5` | F07-GX verification script; regression scripts adapted; cover `sizes` |
| this report | docs |

## 2. Identity and catalog

- Title "Runly Games" in the standard `PageHeader`; the old "Juegos de MirAI" text is gone from the catalog, the `/jugar`
  command ("Runly Games: Orbit, Saltos y Bump"), the shared sound description and the Bump settings.
- Sound controls moved from a loose section to a "Sonido" popover in the header: one control, no extra container.
- Cards use the existing `glass` surface over a soft brand-tinted backdrop, equal height per row, record pinned to the
  bottom of each card. Labs tag kept on Bump. Light and dark follow the app tokens. No new logo was made.
- Covers: Bump keeps the approved Jelly World cover untouched. Orbit keeps its cover. Saltos uses the provisional CSS
  composition (gradient, platforms, MirAI mark): better than before, but it is not art. Recommendation: Saltos and Orbit
  each get an artistic cover later, from the art team (no sprites or art were touched here).
- Screenshots: `before` is the modal reported by the owner (`before/catalog-modal.png`); `after` in `after/`.

Layout checks (per profile, light and dark): three cards, no horizontal overflow, cards of one row share height and stay
inside the viewport, no clipped text, title is "Runly Games", no page errors. Profiles: 320, 360, 390, 430, 768, 1024, 1920,
phone landscape (Chromium), desktop Firefox and WebKit, WebKit phone. Not covered: very long texts and extra games (only the
three real games exist; the grid is data driven).

## 3. Routes and authorization

A route is never an authorization. `GamesScreen` renders a game only if the person may see it:
- unknown id: redirect to `/app/juegos`;
- Bump (Labs): needs the local Labs flag or the server's grant (`GET /games/bump/access`); otherwise redirect plus the
  message "Runly Bump no está disponible para ti"; the catalog also hides it;
- company switch: the grant is asked again; while unanswered the game is not rendered, so a room is not carried across
  companies (the Bump unmount releases its socket).
The server remains the authority (tickets, rooms, results, company and person gates are unchanged).

Verified (Chromium, Firefox, WebKit unless noted): direct open of each game, reload stays in the game, card click, back,
forward, new tab (Chromium), unknown id, denied Bump by URL (client guard with the access answer mocked in the browser),
server grant without the Labs flag, signed-out and expired session (guard shows sign-in, no game). Not covered: real
Preview-mode company/person lists and a disabled Labs mode on the server (the lab runs `labs`); those are API rules
covered by the existing games API tests, and a role-less member's access follows `GET /games/bump/access`.

SPA fallback: the dev and preview servers and the lab's static server serve `index.html` for these paths (tested by
direct loads). Production nginx was not touched; its existing `try_files ... /index.html` fallback is what resolves
`/app/*`, so `/app/juegos*` needs no new rule. Not verified on a real nginx.

## 4. AI independence

Entry points tested with the lab (MirAI off, no provider keys, no AI credits): `/jugar` in the search box, Ctrl+K "Abrir
Runly Games", direct URL, invitation link. All open without any request matching mirai/groq/openrouter/ollama/llm. Five
taps on MirAI cannot be tested where MirAI does not exist (it is the mascot's own easter egg); it only calls the same
`setPlaying`. A user without games access still reaches the catalog (Saltos, Orbit), Bump hidden.

## 5. Lifecycle, transfer, memory (Chromium, CDP counters)

| Measure | Value |
|---|---|
| Runly start (Home), whole app | 606 requests, 6.7 MB, 3.4 s; no game bundle, no game asset, no AudioContext |
| Catalog opened in-app | 5 requests, 84 KB, 0.9 s; no game chunk, no music, no atlas |
| Open Saltos from the catalog | 30 requests, 0.51 MB, 0.9 s |
| Open Orbit | 55 requests, 0.56 MB, 1.1 s |
| Open Bump (menu) | 21 requests, 1.49 MB, 1.0 s |
| After 15 open/close cycles | listeners 747 -> 610, DOM nodes 3046 -> 3115, heap 25.0 -> 23.6 MB |
| AudioContexts across all of it | 1 made, 0 closed (the shared singleton), none per game left running |

Checks: one instance per route in every cycle; Saltos -> Orbit and Bump -> Orbit by route replace the previous game;
game -> Home leaves no canvas or Bump menu. The start transfer (606 requests) is the whole Runly shell and is not related
to games; reducing it is out of scope.
Not measured: back during a live online match, navigation during a reconnection, sign-out during a match. Known behavior:
leaving the Bump route unmounts the game and closes its socket, which the server treats as a disconnection (20 s grace, then
forfeit). The rule is unchanged. A "leave the match?" confirmation was not added: the router in use (`BrowserRouter`) has
no navigation blocker, and adding one needs the data router. Proposal: wrap the Bump overlay's exit in the existing
`ConfirmDialog` when `bumpPresence() === "match"`, and for browser back use `beforeunload`-style guard only if the owner
wants it.

## 6. Invitations

Bump publishes where it is (`games/bump/online/presence.js`: null, "menu", "together", "match", ...). The notification
layer no longer reads the URL: the global toast is skipped only while Bump is mounted, which shows its own banner (or the
lobby list, or the menu counter during a match, so the invitation is not lost).

Verified in the lab (two people, a third for simultaneity): invitee at Home, in the catalog, in Saltos, in Orbit: toast, game
not opened by itself; invitee in the Bump menu: in-game banner and no toast; after a reload the pending invitations are
listed; two invitations from two rooms at once are listed; the link `?juego=bump&sala=CODE` opens `/app/juegos/bump` and
does not join by itself. Not verified in this phase: invitee inside a match (code path: banner hidden, invitation kept in
the list, toast skipped), expired invitation, other company, company switch (existing F05 API tests cover expiry and
company isolation; browser coverage of them was not rerun because `verify-runly-bump-f05.mjs` needs the development
database and is not lab-safe).

## 7. Host decision

Options: A keep modal host; B dedicated immersive page; C shared GameShell with presentation modes.

| Concern | Finding |
|---|---|
| Bump, Orbit | Already full-viewport overlays with their own safe-area, focus and Escape handling; they only needed a URL |
| Saltos | A small dialog, fine for a casual game |
| Focus restore | Dialog returns focus to the card on close; Orbit rearms its back handler |
| Reload, deep links, invitations | Solved by the route, independent of the presentation |
| Audio, suspension | Owned by each game (visibility, pause); unchanged |

Decision: keep the existing overlays, now mounted by route (`GamesScreen`), which delivers the benefit the owner asked
for (own URL, reload-safe, no dependence on the host store). Not done: a dedicated immersive page or a GameShell. They
add a second presentation path, change focus and safe-area behavior of three certified games and have no verifiable
benefit today. Revisit when a game needs a presentation the overlay cannot give (for example a landscape-locked arcade
mode); then C is the shape: `GameShell({ presentation: "overlay" | "page" })` used by `GamesScreen`, with games unchanged.

## 8. The 403 incident (separate commit `16b71d915`)

Cause confirmed in F07-PRE: queries enabled by the token only. Fix: `useCan(permission)` (pure rule in
`auth/permissionKnown.js`, tested) enables the background polls only when the loaded profile for the active company holds
the permission: floating chat list (`chat.conversations.read`), support inbox (`chat.support.manage`), notification summary
in Home pulse and MirAI companion (`notifications.read`), MirAI status (`chat.mirai.use`, answered locally as unavailable
without a request). No filter hides errors; the server still enforces everything. Unit test covers admin, role-less member,
chat-only member, pending profile and another company's profile. Not browser-verified with a role-less member (the lab
users are admin or default role); the pure rule and lint are verified.

## 9. Regressions (device lab)

| Suite | Result |
|---|---|
| `verify-games-f07gx.mjs` catalog | 111/111 |
| routes (3 engines, denied, signed out, expired) | 40/40 |
| entry points | 8/8 (Chromium) |
| lifecycle and transfer | 26/26 |
| invitations | 21/21 |
| F03 solo (`verify-runly-bump-f03`) | 350/350 (after adapting the catalog helper) |
| F04 multiplayer | 41/41 |
| Bump lab, 3 engines, desktop and phone (`verify-runly-bump-lab`) | 139/139 |
| F06-AFI audio (`verify-runly-bump-f06afi`) | 117/117 |
| F06-AVI visual (`verify-runly-bump-f06avi`) | 251/251 (one check relaxed, see below) |
Excluded: F05 script (`verify-runly-bump-f05.mjs`) reads `DATABASE_URL` and would touch the development database; replaced by
the invitation section above. `verify-mirai-orbit*`, `verify-mirai-game-u6`, `verify-mirai-sounds-u6` log in with the E2E
user of the development database and have no lab guard, so they were not run; Orbit and Saltos opening, routes and cycles are
covered by the F07-GX script, their gameplay was not retested. Scripts changed: F03/F04/lab/F06-AVI sign in with the device
lab's own people; F03, lab and F06-AFI reopen the game from the catalog route because closing a game now returns there.
Lint and `pnpm build:web` pass.

## 10. Multimode readiness

See `RUNLY_BUMP_F07PRE.md` for the mode contract, protocol and arena registry. Nothing in the protocol or schema changed.

## 11. Mode selector proposal (not built)

Principle: one Bump menu, one lobby, one character picker, one settings screen, one audio setup, one invitation flow,
one results shell; only the mode-specific parts vary.

```
Menu (unchanged)
  Jugar solo ----------.
  Jugar con compañeros -+--> Mode step (only when 2+ modes are "playable")
  Estadísticas          |       [ Competitivo ]  Last Bump Standing
  Ajustes               |       [ Cooperativo ]  Survival Together   (hidden until playable)
                        |       Each row: name, one line, players, "solo / con compañeros" chips
                        '--> Setup (shared shell, mode panel inside) -> Lobby (shared) -> Match -> Results (shared shell, mode body)
```

- Today only Last Bump Standing is playable, so the mode step is skipped and the flow equals the current one.
- Declared-but-not-playable modes live in an internal registry (`availability: "design"`) and never render.
- The chosen mode id is remembered per person in the existing Bump store (preference), sent in room creation, shown in the
  lobby header and in invitations ("Sala de Survival Together").
- Setup: shared parts (character, bots, level) stay; each mode contributes its own panel from its `ui.Setup`.
- Results: shared shell (standings, rematch, exit) with the mode's body component.
- Audio: music keys per mode in the mode's `ui.music`, falling back to the current loops.
- Preferences and stats: keyed by mode id; the company opt-in for rankings stays company-wide.
- Visual direction: modes as two or three large glass tiles with the arena preview, the same card language as this catalog,
  not a list of buttons.

## 12. Final numbers and the frozen candidate

See section 13.

## 13. Closing record

- Full F07-GX script on a fresh lab: 206/206 (catalog 111, routes 40, entry 8, lifecycle 26, invitations 21). Lab guard: 0 violations.
- F06-AVI: first run 250/251. In Firefox the routed catalog requests the same cover file twice (one tier, one file; Playwright
  Firefox runs with the cache off). The `sizes` attribute was aligned with the page grid and the check now counts distinct
  files. The double request in Firefox remains and is not understood; it costs one 640 px WebP. Open item.
- Unit tests 98/98 (commands, palette, universal, permission rule, Bump). ESLint on `apps/desktop/src` and the new script: clean.
  `pnpm build:web` passes (the lab builds the same sources).
- Frozen candidate: `bump-last-standing-rc-75a0a24ca` still resolves to `75a0a24ca`. No art, audio, protocol or schema file changed.
- New development candidate: `3ed1e8ad5` plus the commit holding this report and the F06-AVI check change (SHA in the final message).
- Limitations: no real Safari or physical phone; Firefox font downloads are blocked by the lab and ignored in the error
  filter; not tested: invitee inside a match, expired or cross-company invitation in the browser, company switch inside a
  game, reconnection or sign-out during a match, role-less member for the 403 fix, production nginx; the Orbit/Saltos
  gameplay scripts (`verify-mirai-*`) were excluded because they are not lab-safe.
- Review package: `runly-games-f07gx-review.zip` (report, screenshots before/after, measurements, logs).
