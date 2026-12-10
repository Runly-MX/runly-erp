# Runly Bump Jelly World: technical asset inventory for the Premium Master Bundle

For the F06-Art team producing the official bundle. It lists exactly what the game needs, at which size and in which
file, so every delivered file drops into place without code changes. It comes from the F06 visual audit
(`RUNLY_BUMP_F06_VISUAL_AUDIT.md`) and its 118 real captures.

When shared on its own (the inventory ZIP), this file travels with a `references/` folder: twelve F06-P captures of the
current game (catalog card, menu, desktop, portrait and landscape matches, collapse, round end, results, lobby). They
show placement and scale only; they are browser-emulation captures, not art direction.

**Do not produce:** new characters, new logos, or redesigned characters. Art Pack RC2.1 remains the source of the five
characters, and the logo is the approved one. Crystal Islands is only the first arena; brand pieces must not be built
around it.

## 1. Brand reference

- **Name:** Runly Bump Jelly World.
- **Personality:** multicolored, jelly, playful, competitive.
- **Character colors:**

  | Character | Color |
  |---|---|
  | Splash | `#20B8FF` |
  | Berry | `#F238A0` |
  | Mint | `#46DCAB` |
  | Grape | `#9B59EF` |
  | Sunny | `#FFD333` |
  | Jelly Violet (outlines, deep accents) | `#3B0767` |
  | Pearl White ("RUNLY", highlights) | `#FFFFFF` |

  The game scopes these as CSS variables to `.bump-root`; Runly's global tokens and the other games keep their own.

- **Logo (approved, delivered in Brand Assets Pack V1 RC1, see section 6):**
  - "RUNLY" in pearly white;
  - "BUMP" with letters in blue, pink, mint green and yellow;
  - a violet outline.
- **Game surfaces:**
  - deep navy (`#0f1730` to `#1c2d5c`) under glossy jelly panels;
  - text white at 86-100 % for body copy, 62 % minimum for secondary text;
  - every pairing checked against WCAG AA.
- **Text in images:** never bake Spanish UI text into images. The game sets all text live, except the logo.

## 2. Delivery conventions

- **Color:** sRGB, 8 bits per channel.
- **Raster:** WebP.
  - Opaque art at quality 82-86.
  - Alpha art as lossless or quality-90 WebP with straight alpha. No halo: bleed edge colors 2 px into transparency.
- **Vector:** SVG.
  - Outlines converted to paths; no fonts, scripts, external references or filters that need a browser feature flag.
  - viewBox set; no fixed width/height.
- **Audio:** OGG (Vorbis 96-128 kb/s or Opus 64-96 kb/s) plus an M4A (AAC-LC 96-128 kb/s) copy of each file.
  - 48 kHz, peak -1 dBFS, loudness about -16 LUFS for music and -14 LUFS short-term for effects.
  - Music loops must loop sample-accurately (no click at the seam).
- **Two quality tiers**, like the existing atlases:

  | Tier | Used by | Comparable to |
  |---|---|---|
  | `high` | "Estándar" quality (DPR up to 2) | `sky-1600.webp`, 256 px atlases |
  | `low` | "Ligera" quality and small phones (DPR up to 1.25) | `sky-840.webp`, 128 px atlases |

- **Bundle layout:** mirror the paths in the table below, relative to `apps/desktop/src/assets/games/bump/`. A file at
  its path is picked up at build time by `apps/desktop/src/games/bump/brand.js`; a missing file keeps the current CSS
  fallback.
- **Provenance:** keep a `SOURCE.sha256` line per file, as RC2.1 does.

Current reference sizes:

| File | Dimensions | Weight |
|---|---|---|
| sky | 1672x941 / 840x473 | 87 / 31 KB |
| arena atlas | 2048x1294 / 1024x871 | 1.6 MB / 638 KB |
| character atlases | 1024 / 512 px wide | 515-666 KB / 156-210 KB |
| Orbit catalog cover | 512x512 | 20 KB |

## 3. Assets (8 from the audit, plus the logo slot)

Transfer budgets are per file, after compression. "Loads" says when the file is requested. Nothing in Bump is requested
at Runly start, and that must stay true.

| Id | Asset | Screen | Dimensions high / low | Aspect | Format | Transparency | Budget high / low | Loads | Path (`assets/games/bump/…`) |
|---|---|---|---|---|---|---|---|---|---|
| A1 | Catalog cover: the five Bumpys in Jelly World, not centered on Crystal Islands. Keep a safe center 80 % wide x 70 % tall: the card crops with `object-cover` and a "Labs" tag sits top-left (keep the top-left 25 % x 18 % free of faces) | Runly Games catalog card (16:10, up to 420 CSS px wide) | 1280x800 / 640x400 | 16:10 | WebP | no | 140 KB / 50 KB | when the catalog opens | `brand/catalog-cover-high.webp`, `brand/catalog-cover-low.webp` |
| A2 | Menu backdrop: Jelly World scenery behind the menu, setup, lobby and statistics. Low detail in the center column where panels sit (desktop center 720 px; phone full width), richer at the edges and bottom | menu, solo setup, together, lobby, statistics, settings | landscape 1920x1080 / 1280x720; portrait 1080x2340 / 720x1560 | 16:9 and 9:19.5 | WebP | no | 220 KB / 90 KB each | when Bump opens (menu) | `brand/menu-backdrop-landscape-high.webp`, `…-landscape-low.webp`, `…-portrait-high.webp`, `…-portrait-low.webp` |
| A2b | Optional parallax front layer (bubbles, crystals, soft clouds) moving at most 12 px; skipped with reduced motion | same as A2 | same as A2 | same as A2 | WebP | yes | 120 KB / 45 KB each | with A2 | `brand/menu-backdrop-front-{landscape,portrait}-{high,low}.webp` |
| L1 | Approved logo. **Delivered** (Brand Assets Pack V1 RC1) as an emblem, not the 8:3 wordmark first specified; see section 6 for the files in use | menu header | 512x484 / 256x242 | about 1.06:1 | WebP | yes | 64 / 27 KB | when Bump opens | `brand/logo-main-high.webp`, `brand/logo-main-low.webp` |
| A3 | Contact shadow: soft ellipse under each Bumpy, darkest center about 45 % alpha, fading to 0 | match (every Bumpy) | 256x128 / 128x64 | 2:1 | WebP | yes | 8 KB / 4 KB | with the match art | `fx/contact-shadow-high.webp`, `fx/contact-shadow-low.webp` |
| A4 | Bump impact burst: 6 frames in one horizontal strip, centered, at 60 fps playback over 100 ms (frames shown 16-17 ms each, last frame fades) | match: a Bump connecting | 6 x 256x256 = 1536x256 / 6 x 128x128 = 768x128 | 6:1 strip | WebP | yes | 90 KB / 35 KB | with the match art | `fx/impact-burst-high.webp`, `fx/impact-burst-low.webp` |
| A4b | Brace shimmer: 6-frame loop, a shield arc read from above (fits the 2.5D ground ellipse, 0.57 vertical compression) | match: a Bumpy holding Brace | 6 x 256x256 / 6 x 128x128 | 6:1 strip | WebP | yes | 90 KB / 35 KB | with the match art | `fx/brace-shimmer-high.webp`, `fx/brace-shimmer-low.webp` |
| A5 | Player marker set: 8 shapes (circle, square, triangle, diamond, pentagon, hexagon, star, cross) in the jelly style, white inner area for the number (the game writes the digit). Must work on top of any Bumpy and on the floor | match: badge above each Bumpy and the ground plate | SVG, 8 symbols with ids `marker-circle` … `marker-cross`, each in a 64x64 viewBox | 1:1 | SVG | yes | 20 KB | with the match art | `brand/markers.svg` |
| A6 | Winner celebration: 8-frame burst (jelly confetti or crystal sparkle), not character-specific. Skipped with reduced motion | match end and round end, winner only | 8 x 384x384 = 3072x384 / 8 x 192x192 = 1536x192 | 8:1 strip | WebP | yes | 150 KB / 55 KB | on the first round end | `fx/celebration-high.webp`, `fx/celebration-low.webp` |
| A7 | Jelly panel material (optional): tileable 256x256 highlight/noise texture overlaid at low opacity on panels and buttons. The look already exists as CSS tokens; this only adds texture | menus, lobby, results, cards | 256x256 (single tier) | 1:1, tileable | WebP | yes | 12 KB | when Bump opens | `brand/jelly-texture.webp` |
| A8 | Audio: three music loops plus replacements for the 14 synthesized effects | whole game | music: 60-90 s loops; effects: 0.05-0.8 s | n/a | OGG + M4A | n/a | music 900 KB per loop (OGG); effects 15 KB each, 120 KB total | music: on the first user gesture in the menu (autoplay rule); effects: with the match | `audio/menu-loop.{ogg,m4a}`, `audio/lobby-loop.{ogg,m4a}`, `audio/match-loop.{ogg,m4a}`, `audio/sfx/<cue>.{ogg,m4a}` |

### A8 effect cues (names are fixed by `games/bump/audio.js`)

| Cue | When it plays |
|---|---|
| `tick` | countdown |
| `go` | round start |
| `bump` | your Bump |
| `hit` | a hit you gave or took |
| `hitFar` | a hit between others, quieter |
| `blocked` | a Brace blocks |
| `fall` | someone falls |
| `fallMe` | you fall |
| `warning` | a ring is about to collapse |
| `sudden` | late round |
| `win` | you win the round |
| `roundEnd` | someone else wins the round |
| `matchWin` | you win the match |
| `matchEnd` | the match ends |

## 4. Interface changes (no asset needed; done in code, F06-P)

| Id | Change | Screen | Dimensions / layout rule | Status | Code |
|---|---|---|---|---|---|
| U1 | Adaptive camera: frames the people still playing (the live tiles with reduced motion), eases between framings, respects the HUD and, in portrait, the touch controls | match | scale between "whole island" and 1.7x, capped at about 75 CSS px characters so large screens keep the whole island | done in F06-P | `games/bump/render/framing.js` |
| U2 | Sticky action row in the lobby | lobby | docked footer: 48 px buttons, padding and the bottom safe area; the rest scrolls | done in F06-P | `online/OnlineLobby.jsx` |
| U3 | Player labels anchored to their Bumpy, with de-collision | match | stem from badge to head; badges pushed apart vertically | done in F06-P | `render/identity.js`, `render/renderer.js` |
| U4 | Dimmed arena while reconnecting | match (online) | 45 % navy veil with a status chip | done in F06-P | `BumpGame.jsx` |
| U5 | Shared volume for Runly Games (general, effects, music) | Bump settings, Runly Games catalog | — | done in F06-P | `games/shared/GameSoundControls.jsx` |

## 5. Acceptance checks for each delivered file

1. The path and name match the table. Both tiers are present when two are listed.
2. Dimensions are exact and the weight is within budget.
3. sRGB; no embedded ICC other than sRGB; no metadata with personal data.
4. Alpha files have no halo on the navy game background or on the island.
5. No UI text, numbers or names baked in (logo excepted).
6. Strips: equal frames, left to right, no padding between frames.
7. Audio loops are seamless, -1 dBFS peak, within loudness targets, with both OGG and M4A.
8. A `SOURCE.sha256` entry for every file.

## 6. Delivered: Brand Assets Pack V1 RC1 (F06-BI)

The pack (`runly-bump-brand-assets-v1-rc1.zip`, master, and `runly-bump-brand-runtime-v1-rc1.zip`) was verified and
eleven of its runtime files were incorporated without changes to the artwork: re-encoded from the pack PNGs to WebP
(quality 90, alpha quality 100) by `scripts/bump-brand-import.mjs`. Hashes and the source of each file are in
`assets/games/bump/brand/SOURCE.sha256` and `brand/PROVENANCE.json`; a unit test rejects any unpinned file.

| Slot | File (`assets/games/bump/brand/…`) | Dimensions | Weight | Used by |
|---|---|---|---|---|
| L1 | `logo-main-high.webp`, `logo-main-low.webp` | 512x484 / 256x242 | 64.4 / 26.7 KB | menu header (srcset by displayed size and DPR) |
| L2 | `logo-compact-high.webp`, `logo-compact-low.webp` | 512x267 / 256x134 | 43.4 / 18.2 KB | menu on short landscape views; catalog provisional cover (low) |
| I1 | `icon-256.webp`, `icon-128.webp`, `icon-64.webp` | 256 / 128 / 64 square | 27.1 / 10.5 / 4.0 KB | catalog card (128/256), in-game HUD chip (64/128) |
| D | `decor-crown.webp` | 104x83 | 4.7 KB | results, over the winner |
| D | `decor-spark-gold.webp`, `decor-spark-purple-small.webp` | 78x80, 53x56 | 2.3 / 1.5 KB | menu logo accents (twinkle only without reduced motion) |
| D | `decor-island-green-small.webp` | 146x103 | 5.2 KB | statistics empty state |

Total 207.9 KB on disk; a session transfers only what its screens show (catalog 46 KB, Bump menu 80 KB more).
Not incorporated: the pack's master originals, the mono icon variants (no screen needs a single-colour icon yet), the
remaining decorations, its `brand.css` (it declares tokens on `:root`; the game scopes its own instead) and the seven
`candidates/` files, which the pack marks as not approved. Runly's favicon and app icon are unchanged.

## 7. Remaining needs, A05-A10

One row per need still open after the Brand Pack. The phase grouping (A05-A10) is the engineering proposal for the next
art deliveries; the art team may regroup it. Every slot keeps its current fallback until its file lands at the path.

| Resource | Id | Phase | Status | Final path (`assets/games/bump/…`) | Dimensions high / low | Format | Transparency | Transfer budget high / low | Consumer screen | Pending art dependency | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Catalog cover | A1 | A05 | pending; provisional CSS composition (gradient, official icon, compact logo), marked `data-provisional` | `brand/catalog-cover-high.webp`, `…-low.webp` | 1280x800 / 640x400 | WebP | no | 140 / 50 KB | Runly Games catalog card | Jelly World scenery; RC2.1 characters as they are | P1 |
| Menu backdrop | A2 | A05 | pending; navy gradient | `brand/menu-backdrop-{landscape,portrait}-{high,low}.webp` | 1920x1080 / 1280x720; 1080x2340 / 720x1560 | WebP | no | 220 / 90 KB each | menu, setup, together, lobby, statistics, settings | same scenery as A1, quiet centre column | P1 |
| Backdrop parallax layer | A2b | A05 | optional, not started | `brand/menu-backdrop-front-{landscape,portrait}-{high,low}.webp` | as A2 | WebP | yes | 120 / 45 KB each | as A2 | A2 | P3 |
| Contact shadow | A3 | A06 | pending; canvas ellipse | `fx/contact-shadow-{high,low}.webp` | 256x128 / 128x64 | WebP | yes | 8 / 4 KB | match | none | P2 |
| Bump impact burst | A4 | A06 | pending; code flash | `fx/impact-burst-{high,low}.webp` | 1536x256 / 768x128 (6 frames) | WebP | yes | 90 / 35 KB | match | none | P2 |
| Brace shimmer | A4b | A06 | pending; canvas arc indicator | `fx/brace-shimmer-{high,low}.webp` | 1536x256 / 768x128 (6 frames) | WebP | yes | 90 / 35 KB | match | none | P2 |
| Player markers | A5 | A07 | pending; canvas shapes from `render/identity.js` | `brand/markers.svg` | 8 symbols, 64x64 viewBox | SVG | yes | 20 KB | match badges and ground plates | must keep the 8 shapes and slot colours of `identity.js` | P2 |
| Winner celebration | A6 | A08 | pending; crown decoration over the winner covers results only | `fx/celebration-{high,low}.webp` | 3072x384 / 1536x192 (8 frames) | WebP | yes | 150 / 55 KB | round end, match end | none | P2 |
| Jelly panel texture | A7 | A09 | optional, not started | `brand/jelly-texture.webp` | 256x256 | WebP | yes | 12 KB | menus, lobby, results | none | P3 |
| Music and effects | A8 | A10 | pending; synthesized effects, no music | `audio/*.{ogg,m4a}`, `audio/sfx/<cue>.{ogg,m4a}` | 60-90 s loops; 0.05-0.8 s effects | OGG + M4A | n/a | 900 KB per loop; 120 KB effects | whole game | none | P2 |
