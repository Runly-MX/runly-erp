# Runly Bump F06-P: premium UX and art integration preparation (report)

Spec: `docs/superpowers/specs/2026-12-09-runly-bump-f06p-premium-ux-design.md`. Plan:
`docs/superpowers/plans/2026-12-09-runly-bump-f06p-premium-ux.md`. Art inventory: `RUNLY_BUMP_ART_INVENTORY.md`.

Founder Preview stays off. Nothing was pushed, published or deployed. No new characters, logos, covers, sounds or music
were made, and no placeholder art was added. The 20-room limit and every mode rule are unchanged. Survival Together,
Bump Ball and Crystal Rescue were not started.

All results below come from browser emulation (Chromium, Firefox, WebKit from Playwright) with software raster on the
development machine, against a private API (4090) and web preview (5290). **Physical-phone certification is still
pending.**

## 1. What changed

| Id | Change | Where |
|---|---|---|
| U1 | Framing camera. It frames the Bumpies still standing inside the space the HUD leaves (and, in portrait, the touch controls). Zoom runs from "whole island" up to 1.7x, capped at about 75 CSS px characters. It eases between framings (about 0.18 s) and snaps with reduced motion, where it frames the live tiles instead. Visual only: the sim, collision radius and mode rules never read it. | `render/framing.js`, `render/projection.js`, `render/renderer.js`, `BumpGame.jsx` |
| U2 | "Estoy listo" and "Iniciar" sit in a docked footer with the bottom safe area. The rest of the lobby scrolls. Long names truncate with a `title`. The start hint is tied to the button with `aria-describedby`. | `online/OnlineLobby.jsx`, `bump.css` |
| U3 | Identification of 8 players. Each player gets a thick ring in the slot colour plus the slot shape flat on the ground in front of the feet. The local player gets a second white ring and a "Tú" tag. Over-head badges (shape + number + colour) stack into a column in clusters, with a stem back to the head. The local slot is the online slot (it was always slot 0). | `render/identity.js` (`stackBadges`), `render/renderer.js` |
| U4 | While reconnecting or offline, a 45 % veil covers the arena with a status chip. | `BumpGame.jsx`, `bump.css` |
| U5 | Shared Runly Games sound. The existing preference (`runly.mirai.sound.v1`) gains `mix { music, effects }`; there is no new key. General volume and effects apply live in Bump. Orbit splits effects from its ambient music, and Saltos game sounds ride the effects level. `GameSoundControls` appears in Bump settings and in the Runly Games catalog. | `lib/mirai/sounds.js`, `games/shared/GameSoundControls.jsx`, `bump/audio.js`, `orbit/audio.js` |
| UI | Jelly World foundation in CSS: brand palette tokens, glossy surfaces for cards, chips and icon buttons, buttons with depth and a press state, badges, empty states and a light-theme token set. Reduced motion removes the press motion. The UI uses no static images. | `bump.css` |
| Art | Premium Master Bundle integration points (`brand.js`), wired with fallbacks: A1 catalog cover (one-file glob, `srcset`), A2 menu backdrop per orientation (CSS variable over the existing gradient) and L1 logo (the text title stays the accessible name). The other slots (A2b, A3, A4, A4b, A5, A6, A7, A8) are declared with their paths, but nothing consumes them yet. Their consumers come with the bundle. | `brand.js`, `hud/Menu.jsx`, `GamesCatalog.jsx` |

### Camera numbers

The figures below are scale in CSS px per world unit (a Bumpy is 1.25 units wide). They are computed from the framing
rules and match the captures.

| View | Before | After |
|---|---|---|
| Portrait phone 390x844, 8 players at start | 31 | about 42 (1.37x) |
| Portrait phone, players clustered or late round | 31 | up to 53 (1.7x) |
| Landscape phone 844x390 | 31 | up to 54 (1.7x) |
| Desktop 1280x800 | 82 | 72, whole island |

On desktop the island now sits below the HUD instead of under it. It is about 12 % smaller and the outer ring is always
visible. An earlier zoomed desktop variant hid the outer ring and was dropped.

## 2. Validation

Verified: 2026-12-09 (private API 4090 + preview 5290, final build b2eee783b, browser emulation only).

| Check | Result |
|---|---|
| Unit tests: Bump, Orbit, shared, MirAI sounds (new framing, badge-stacking and mix tests included) | 60/60 |
| Cleanup attribution test | 1/1 |
| ESLint on every touched file | clean |
| F03: solo matches on 12 phone cases plus desktop (keyboard, reduced motion, sound, both qualities, no Bump file at Runly start, Orbit and Saltos regressions, focus, loop and listeners released on close) | 345/345 on the final build (330/330 on the build before the tile-cache change) |
| F04: two real users, online rooms, reconnect | 41/41 |
| F05: invitations, lobby rules, stats, settings | 44/44 |
| Lab (F02), three engines | 139/139 |
| Captures after F06-P (same 118 states as F06) | 118, 0 missed |
| Before/after comparison sheets | 52 |

### Contrast (WCAG)

| Pair | Ratio |
|---|---|
| Jelly text on the lightest surface stop | 6.8 |
| Jelly text at text height (gloss faded) | 9.1 |
| Jelly gloss top edge, where no text sits | 4.1 |
| Lobby dock hint | 8.9 |
| "Tú" tag | 17.4 |
| Light-theme tokens | 15.4 |
| Jelly badge | 12.1 |

### Frame rate in emulation (informative)

| Case | Result |
|---|---|
| Chromium, both qualities, desktop and phones | 60 fps, p95 16.7–16.8 ms |
| WebKit phones, same day, framing on | 21.8–25.4 fps |
| WebKit phones, same day, framing off | 23.8–25.6 fps |

Framing costs about 1–2 fps on WebKit's software raster. A padded tile cache, drawn scaled while the camera moves and
redrawn at most every 120 ms, keeps the 37-tile redraw off most frames. Earlier-day WebKit figures (23.7–29.4 fps) were
measured under a different machine load and are not a like-for-like baseline. Physical phones will decide.

## 3. E2E data cleanup

The cleanup ran only on the E2E company (the script refuses any company whose name lacks "E2E"). Attribution is per
record and limited to the two test users (`E2E_USER_EMAIL` and `.e2e/bump-f04-users.json`). Both must be members of
that company, or the script stops.

| Records | Filter | Final dry run 2026-12-09 | Deleted 2026-12-09 |
|---|---|---|---|
| `game_match_result` | every human participant is a test user (bots allowed) | 46 of 46 | 46 |
| `notification` (`sourceType` games) | `games.bump.invite`, recipient is a test user, and the title names a test user as sender | 20 of 20 | 20 |
| `user_preference` (leaderboard opt-in of that company) | owner is a test user | 1 of 1 | 1 |
| `game_company_settings` | none: this is company configuration | 1 | kept |

Users, memberships, permissions and every other table were not touched. Record ids go to a git-ignored file under
`.e2e/` (`bump-e2e-cleanup-<date>.json`) and are never committed. The counts include the records the F06-P validation
runs themselves created; a dry run after the deletion reports 0 of 0 in all three tables.

## 4. Deliverables (local, git-ignored)

- `.e2e/shots/runly-bump-art-inventory.zip`: the inventory plus 12 reference captures, ready to share with ChatGPT.
- `.e2e/shots/runly-bump-f06p/after/` (+ `after.zip`): 118 captures after F06-P.
- `.e2e/shots/runly-bump-f06p/compare/` (+ `compare.zip`): 52 before/after sheets.
- Scripts: `scripts/bump-f06-capture.mjs --out=<dir>`, `scripts/bump-f06p-compare.mjs`, `scripts/bump-e2e-cleanup.mjs`.

## 5. Known issues and pending work

- Physical-phone certification (iPhone and Android, both orientations) is pending, as is the VPS proxy check from F06.
- The Runly Games catalog is a bottom sheet on phones. Its header overlaps the first card while scrolling, and the F06
  capture shows the same, so this predates F06-P. It belongs to the shared `DialogContent` sheet, not to Bump.
- Art slots A2b, A3, A4, A4b, A5, A6, A7 and A8 have paths and loaders but no consumer yet. Each needs a small
  integration when its file arrives. The acceptance checks are in the inventory, section 5.
- In-game Jelly surfaces stay dark by design (they sit over the arena). The light tokens serve surfaces on light chrome.
