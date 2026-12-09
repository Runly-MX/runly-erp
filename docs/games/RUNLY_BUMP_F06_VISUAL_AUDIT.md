# Runly Bump F06-A: visual and audiovisual audit

Audit of the real screens, made before any redesign (the brief: no redesign without evidence). Art RC2.1 stays the
official source, and D4/D7/D8 stay accepted. Nothing in this document has been changed in the art.

## 1. How the captures were made

- Command: `node --env-file=.env scripts/bump-f06-capture.mjs --zip`
- Servers: the private pair (API 4090 and web 5290) with the two E2E users of the E2E company.
- Result: 118 captures, none missed.
- Location:
  - images in `.e2e/shots/runly-bump-f06/captures/`;
  - ZIP at `.e2e/shots/runly-bump-f06/runly-bump-f06-captures.zip`;
  - `index.json` lists every file with its viewport, theme and state.

  The `.e2e` folder is git-ignored, so the images are local to this machine and not committed.

| Viewport | Size | Themes |
|---|---|---|
| desktop | 1280x800, DPR 1 | light and dark |
| phone portrait | Pixel 7 emulation | light and dark |
| phone landscape | Pixel 7 landscape emulation | light and dark |

The theme only changes the Runly shell and the games catalog. Bump screens are always dark (`.bump-setup dark`), so
dark captures cover the shell-dependent screens only.

These are Chromium emulation with software raster. **No result here is a physical-device result.**

### States captured (per viewport)

| # | State | Notes |
|---|---|---|
| 01 | Runly Bump card in Runly Games | catalog |
| 02 | main menu | |
| 03-04 | solo setup; difficulty | inline segmented control at these widths |
| 05 | the 5 characters | light theme, one capture each |
| 06 | settings | |
| 07 | statistics with leaderboards off | |
| 08 | together screen; empty invitations | |
| 09 | error: unknown room code | |
| 10-11 | countdown and a match with 8 Bumpys | |
| 12-13 | Bump and Brace | input held, captured 160 ms later |
| 14-17 | collapse, elimination, last two, round end | |
| 18 | results | victory or defeat, whichever happened |
| 19 | paused | desktop only (the script skips it on touch viewports) |
| 20-21 | invitation badge on the menu; invitation card | |
| 22-25 | lobby: created with 1 person, 2 people, 8 participants (2 people + 6 bots), invite panel | |
| 26-31 | online: countdown, 8-player match, reconnecting, reconnected, the other person left, results | |
| 32 | statistics with leaderboards on | company setting turned on, then restored |

Gaps in what the captures show:

- **Phone landscape** has no online flow. The same flow runs in the F04 and F05 verifications.
- **Collapse.** With hard bots and an idle player, the round often ended before the 9 s collapse capture. On desktop,
  state 14 shows the round-end banner over the collapsed arena, not a collapse in progress.
- **Sudden death.** The mode has no separate phase (the 120 s round cap ends in a draw), so state 16 "last two" stands in
  for it. The audio already has a `sudden` cue for an event the mode does not emit.

## 2. Findings

Ordered by impact on a first session. "Evidence" names the capture file (without the viewport/theme prefix).

### Identity and scale

1. **The Runly Bump card in the games catalog has no art of its own** (01).
   - It shows the generic MirAI mascot also used by Saltos. MirAI Orbit, next to it, has a full illustration.
   - This is the first impression of the game and the largest single gap.
2. **Characters are small, especially on phones in portrait** (phone-portrait 11).
   - The camera fits the whole island to the width, so a Bumpy is about 25-30 CSS px tall.
   - The island takes the middle third of the screen; the sky above and below is empty.
   - With 8 players, overlapping Bumpys are hard to tell apart.
3. **Identifying players depends on small markers** (11, 27, 28).
   - Each player has a numbered shape badge and a ring color.
   - Duplicates of the same character (two Splash, two Berry) differ only by those.
   - The badge floats above the character and drifts from it in clusters: markers 5/6 stack, and marker 8 sits beside
     another player.
   - "Tú" and the online name label are small (about 10 px) and can collide with a badge (28).
4. **The participant chips wrap into three rows on phone portrait** (phone-portrait 11).
   - They cover the top-left sky. This is acceptable, but it is the densest part of the HUD.

### Hierarchy and surfaces

5. **The menu is a flat dark gradient with five small Bumpys** (02).
   - There is no scene, island or depth; the play area of the game is not hinted.
   - The secondary buttons ("Jugar con compañeros", "Estadísticas", "Ajustes", "Volver a los juegos") have surfaces
     almost the same as the background, so they read as text rather than buttons.
6. **The lobby pushes "Estoy listo / Iniciar" below the fold at 800 px** (24, 25).
   - With 8 participants the list is taller still. A sticky action row was already suggested in F05; it is now confirmed.
7. **Results, the round banner and the statistics read well** (18, 17, phone-landscape 15, 07, 32).
   - Clear title, ranked rows, focus on "Revancha".
   - Small issue, fixed in F06: "1 pts" now reads "1 pt".

### Depth, effects and motion

8. **The island has strong art (RC2.1). Characters have only a flat ring as their shadow** (11).
   - There is no soft contact shadow, no parallax between sky layers, and no light response on impacts.
   - D4/D7/D8 (lighting, depth, camera) were accepted as they are, so this is noted, not a defect.
9. **Bump and Brace barely change the picture at 160 ms** (12, 13).
   - The pose changes are small at this scale. Impact feedback (squash, a burst or ring, short shake outside reduced
     motion) would make hits readable on phones.
10. **Eliminations and round ends use the face poses (x-eyes) on the banner** (17, phone-landscape 15).
    - This is clear and charming. There is no celebration moment for the winner beyond the banner.

### Status and errors

11. **The reconnection chip "Reconectando…" is clear and placed next to the round label** (28).
    - The arena keeps moving from prediction while it shows. A dim or desaturated arena would tell the person more
      plainly that inputs are not reaching the server.
12. **Empty and error states** (08, 09) are plain, readable alerts in Spanish, consistent with @runly/ui.

### Audio (code review, nobody listened on a device)

13. Cues are synthesized; there are no audio files and no music.
    - The voice cap (6) and the 70 ms per-cue throttle exist, so the F05 worry about stacking is bounded.
    - Volume exists in the shared MirAI game-sound preferences but has no control in Bump. Adding one would change Orbit
      and Saltos too, so it is an owner decision.

### Jelly Liquid coherence

The characters, the island and the sky are coherent (glossy jelly, crystal, pastel sky). The menu, setup, lobby and
statistics are generic dark @runly/ui panels with no jelly material, so moving from menu to match feels like two
products. This is the largest coherence gap after the catalog card.

## 3. Asset inventory (what really needs producing or fixing)

Only items the captures justify. No new characters, arenas or placeholder illustrations.

| # | Asset | Type | Why (finding) | Priority |
|---|---|---|---|---|
| A1 | Runly Bump catalog cover (island + the 5 Bumpys, same framing as the Orbit card) | illustration, from RC2.1 sources | 1 | P1 |
| A2 | Menu backdrop: the island at a distance over the RC2.1 sky (one static layer, plus an optional second for parallax) | illustration, reuse of RC2.1 sky/arena | 5, Jelly coherence | P1 |
| A3 | Soft contact shadow per Bumpy (one shared alpha sprite) | sprite | 8, 2 | P2 |
| A4 | Impact burst (Bump hit) and Brace shield shimmer, 4-6 frames each | sprite sheet | 9 | P2 |
| A5 | Player marker set with a stronger outline and a tail that points at the Bumpy | UI vector | 3 | P2 |
| A6 | Winner celebration (confetti or crystal sparkle), skipped with reduced motion | sprite sheet | 10 | P3 |
| A7 | Lobby/menu panel material (jelly-glass surface token: gradient, inner highlight) | CSS tokens, no image | 5, 6, Jelly coherence | P2 |
| A8 | Audio: short music loop for the menu and lobby, plus recorded cues to replace the synth set (optional) | audio | 13 | P3 |

UI work that needs no new asset:

| # | Change | Finding |
|---|---|---|
| U1 | phone-portrait camera that zooms to the live area of the island instead of fitting the full width | 2 |
| U2 | sticky ready/start row in the lobby | 6 |
| U3 | player label anchored to its Bumpy, with collision avoidance between labels | 3 |
| U4 | dimmed arena while reconnecting | 11 |
| U5 | volume control, if the owner accepts that it is shared by every game | 13 |

## 4. Proposed order (for the owner's decision)

1. A1 + A2 + A7: the first impression and the menu-to-match coherence. This is artwork, so it needs the owner's choice
   of direction before production.
2. U1 + U3 + A5: readability on phones, the platform where most matches will be played.
3. A3 + A4 + A6 + U4: feedback and depth.
4. U2 and U5, then A8.

None of these touch physics or server authority. Per the brief, no major artistic redesign starts before the owner
reviews this inventory.
