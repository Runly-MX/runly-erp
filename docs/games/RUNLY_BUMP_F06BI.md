# Runly Bump F06-BI: Brand Integration V1 and premium experience continuation

Status: closed locally, 2026-12-09. Not pushed, not deployed, no images or packages published. Founder Preview stays
off. Physical-phone and production certification remain pending (section 9).

Scope: the Brand Assets Pack V1 RC1 in the game and the catalog, the shared phone-sheet header fix, the WebKit cost of the
framing camera, and the A05-A10 inventory. Physics, collisions, rules, the simulation rate, multiplayer, Art Pack RC2.1,
decisions D1-D10 and Crystal Islands are unchanged.

## 1. Brand pack verification

Both ZIPs were read from the downloads folder without modification and extracted to a private temporary folder.

| Check | Master (`runly-bump-brand-assets-v1-rc1.zip`) | Runtime (`runly-bump-brand-runtime-v1-rc1.zip`) |
|---|---|---|
| Size | 29,899,630 bytes, 123 entries | 12,648,226 bytes, 96 entries |
| SHA-256 of the ZIP | `326348f176234e17bad890de5ef948f85eb4d66a3342d400a9830ab5f7bb10a8` | `a5a76bf06eb4517d6ce516e294a45e277e1f856c739aac86a6b986dc97a950ae` |
| ZIP CRC of every entry | OK | OK |
| Unsafe paths (absolute, `..`) | none | none |
| Included SHA-256 list | 122/122 match | 95/95 match |
| Runtime files inside the master | identical to the runtime ZIP | — |

Contents read:
- `START-HERE.md`, `manifest.json` (version 1.0-rc1, phases A04-07/A04-08, 50 asset entries, 0 issues) and the
  provenance notes;
- `validation.json`, where the browser and physical tests are marked "not run" (this phase covers the browser part, see
  section 8).

Visual checks:
- dimensions and alpha were checked on every PNG used;
- `previews/brand-light-dark.jpg`, `decor-light-dark.jpg` and `icon-scale.jpg` were reviewed;
- the logos hold on both light and dark grounds.

Not used:
- the seven `candidates/` files, which the pack marks as not approved;
- the master `originals/`;
- the lossless WebP copies, which are too heavy (the full logo alone is 847 KB);
- the pack's `brand.css`, which declares its tokens on `:root`.

## 2. Incorporated files

`scripts/bump-brand-import.mjs --src=<runtime root>` performs the import:
1. checks the pack checksum of each source PNG;
2. requires an alpha channel;
3. encodes WebP at quality 90, alpha quality 100 and effort 6 (sharp).

The artwork itself is not regenerated, recoloured or resized. `--check` confirms the encoding is deterministic.

The output goes to `apps/desktop/src/assets/games/bump/brand/`. `SOURCE.sha256` and `PROVENANCE.json` (source path and
source SHA-256 per file) pin it, and a unit test rejects any unpinned file.

| File | Source in the pack | Size | Weight | SHA-256 (first 16) |
|---|---|---|---|---|
| `logo-main-high.webp` | `runtime/logo-main-512.png` | 512x484 | 64.4 KB | `afdb5ed924913b14` |
| `logo-main-low.webp` | `runtime/logo-main-256.png` | 256x242 | 26.7 KB | `57a7c00bfa8da1e9` |
| `logo-compact-high.webp` | `runtime/logo-compact-512.png` | 512x267 | 43.4 KB | `f71aa582ec2b10c3` |
| `logo-compact-low.webp` | `runtime/logo-compact-256.png` | 256x134 | 18.2 KB | `cfd99d909f06ef71` |
| `icon-256.webp` | `runtime/icon-256.png` | 256x256 | 27.1 KB | `09e0e097fa3f5566` |
| `icon-128.webp` | `runtime/icon-128.png` | 128x128 | 10.5 KB | `2429793403b717e5` |
| `icon-64.webp` | `runtime/icon-64.png` | 64x64 | 4.0 KB | `a0e58be4784c30c0` |
| `decor-crown.webp` | `runtime/decor-crown.png` | 104x83 | 4.7 KB | `ce83bb06ad58b993` |
| `decor-spark-gold.webp` | `runtime/decor-spark-gold.png` | 78x80 | 2.3 KB | `0c441c78093f68eb` |
| `decor-spark-purple-small.webp` | `runtime/decor-spark-purple-small.png` | 53x56 | 1.5 KB | `a888542955a9ede3` |
| `decor-island-green-small.webp` | `runtime/decor-island-green-small.png` | 146x103 | 5.2 KB | `5bad626c96cce767` |

Total: 207.9 KB on disk. Full hashes are in `brand/SOURCE.sha256`. Vite adds a content hash to each file name, so a
changed file invalidates caches by name. The mono icon variants were not imported, because no screen needs a
single-colour icon yet.

## 3. Brand integration

| Place | What changed |
|---|---|
| Identity | Jelly palette as documented. `--jelly-violet` and `--jelly-pearl` are scoped to `.bump-root`; Runly's global tokens, its favicon and app icon, Saltos and Orbit are untouched. |
| Catalog | Official icon (128/256 by DPR) over a provisional CSS composition: gradient from Splash through Grape to Jelly Violet, with the compact logo. Marked `data-provisional="bump-cover"`, it is not final art. The A1 slot is checked first, so the A05 cover replaces it by dropping the files in place. |
| Menu | Main logo with srcset (256w/512w), aspect ratio fixed (no stretching). On short landscape views (height up to 520 px) the compact logo replaces it. The current navy background stays until A05. Two spark decorations twinkle only without reduced motion. |
| Inner screens | A compact chip with the 64/128 icon in the HUD outside matches, not the full logo. Crown over the winner in the results; island art in the empty statistics. |
| Match | No brand art; sprites, arena and markers as in F06-P. Decorations are never collision geometry. |

## 4. Shared phone-sheet header (task 8)

**Root cause.** On phones the sticky `DialogHeader`/`SheetHeader` of the shared bottom sheet was transparent with a
blur and kept its `mb-4`. Rows scrolled behind it stayed readable through it and peeked through the 16 px gap under it.
In the Games catalog this looked like content overlapping the title.

**Fix, at the source** (`packages/ui`):
1. Only where the phone drag context exists, the header gets an opaque fill and its gap becomes padding.
2. The fill is `--card` plus the glass top stop. Each `.glass-overlay` variant exposes that stop as
   `--sheet-header-glass`: default light and dark, reduced transparency, the flat POS card (transparent) and the MirAI
   game dialog.
3. Headers that set their own `mb-`/`pb-` keep it. 38 headers use `mb-0` and 34 use `pb-3`.

Desktop and centered dialogs do not change. The dialog system was not redesigned.

**Audit.**
- `DialogHeader` is used in 269 files and `SheetHeader` in 74; all go through this one class.
- The centered variant (IncomingCallDialog, NoteShareModal) has no drag context and is unaffected.

**Check (24/24).** Chromium phone, WebKit phone and Chromium desktop, light and dark:
- phone headers are opaque, flush with the body, and the content scrolls under them;
- desktop headers are unchanged (transparent, 16 px margin);
- Tab stays inside the dialog;
- Escape closes the catalog;
- a dialog trigger gets focus back after Escape.

The catalog itself opens from the `/jugar` command or five taps, so it has no trigger to return focus to (this was
already the case).

## 5. WebKit framing cost (task 9)

**Method.** The lab gained a "Cámara adaptable (como en la partida)" switch, and `scripts/bump-f06bi-webkit-bench.mjs`
runs an A/B on one page:
- WebKit with iPhone 13 emulation and 8 players;
- the switch alternated off/on over 3 rounds of 5 s each.

Temporary per-section timers (removed) located the cost.

**Origin.** All of the extra cost was in `drawTiles`: 2.4–3.1 ms per frame with framing against 0.04 ms without it.
Actors, markers and the sky did not change. The target chattered across its quantisation steps (22 changes in 5 s), so
the camera never settled and the padded tile layer (about 1930x3290 px at DPR 3) was re-rasterised on most frames.

**Change** (render only):
- `frameTarget` keeps the previous target while the box of players still fits in it and is no more than two scale steps
  looser;
- a forced move reframes with 0.6 world units of slack;
- while the camera moves, the layer redraws at most every 250 ms instead of 120 ms.

Target changes fell from 22 to about 6 per 5 s. Character size, identification, insets, safe areas and the island
limits are unchanged. Reduced motion still frames the tiles without easing. A unit test covers the hysteresis.

| WebKit, iPhone 13 emulation, 8 players | Framing off | Framing on, before | Framing on, after |
|---|---|---|---|
| Render cost, average | 1.5–2.3 ms | 4.3 ms | 2.0 ms |
| Render cost, p95 | 2.3–5 ms | 9.3 ms | 6 ms |
| fps (software raster, swings about 3 fps between rounds) | 14–19 | 13.9 | 18.8 |

These are emulation figures with WebKit software raster, not a physical iPhone. The cost metric (JS and canvas commands
per frame) is the comparable one here; fps is limited by the raster. Measurement on an iPhone is still pending.

## 6. Transfer and memory

`scripts/bump-f06bi-transfer.mjs`, run in Chromium with an empty cache and Pixel 7 emulation, against the private
preview build:

| Phase | Requests | Transfer | Bump files |
|---|---|---|---|
| Runly start (to home) | 622 | 3,054 KB | **0** |
| Catalog opens | 12 | 74 KB | icon-256 (27.4 KB), compact logo low (18.5 KB) |
| Bump opens (menu) | 20 | 1,058 KB | game code and CSS (47 KB), five RC2.1 character atlases at 128 (916 KB), main logo high (64.7 KB), icon-128 (10.7 KB), two sparks (4.2 KB) |
| Match starts | 3 | 654 KB | arena atlas 128 (623 KB), sky 840 (30 KB) |
| Close | 2 | 1 KB | none |
| Reopen | 20 | 6 KB | revalidations only (content-hashed names) |

- The brand adds 46 KB to the catalog and 80 KB to opening Bump.
- No Bump request is made at Runly start.
- The only 4xx responses are `public/website/resolve` 404s during login. They predate this phase and are unrelated to
  games.

**Memory.**

| Moment | JS heap after a forced GC |
|---|---|
| Before opening Bump | 21.0 MB |
| During a match | 22.9 MB |
| After closing | 22.6 MB |
| After a second open/close cycle | 22.8 MB |

The second cycle adds 0.26 MB. Loaded code and the manifest cache account for what is retained, not a growing leak. No
canvas remains in the document after closing; the renderer frees its sky and tile layers.

## 7. Captures and inventory

- Real captures after F06-BI cover the same states as F06-P: desktop, portrait and landscape phone, both themes.
  They are in `.e2e/shots/runly-bump-f06bi/after`.
- Before/after sheets against F06-P are in `.e2e/shots/runly-bump-f06bi/compare`.
- Shared dialog captures are in `.e2e/shots/runly-bump-f06bi/dialog`.

These are browser emulations. The visual direction is presented for review, not declared approved.

`RUNLY_BUMP_ART_INVENTORY.md` now includes the Jelly palette, the delivered pack (section 6) and the A05-A10 table
(section 7) with the requested fields. The inventory ZIP (`.e2e/shots/runly-bump-art-inventory.zip`) carries it with
the twelve refreshed references.

## 8. Validation

Verified: 2026-12-09 (private API 4090 + preview 5290, browser emulation only; no physical device).

| Check | Result |
|---|---|
| Unit tests: Bump (brand pinning, framing hysteresis included), Orbit, shared games, call and MirAI sounds | 71/71 |
| ESLint, whole repository | clean |
| Web build (`pnpm build:web`) | OK |
| F03: solo matches on 12 phone cases plus desktop, Chromium and WebKit. Covers keyboard, reduced motion, sound, both qualities, no Bump file at Runly start, Saltos and Orbit regressions, focus, loop and listeners released on close, zero page errors. | 325/325 (the count depends on how many rounds each match plays; F06-P ran 330 and 345) |
| F04: two real users, online rooms, reconnect (multiplayer unchanged) | 41/41 |
| F05: invitations, lobby rules, statistics, settings | 44/44 |
| Lab, three engines | 139/139 |
| Shared phone-sheet header, keyboard and focus (section 4) | 24/24 |
| Transfer and memory (section 6): no Bump request at start, no Bump 404, canvases released | OK |
| Captures after F06-BI | 118 (the desktop invitation pair timed out once in the online flow and was recaptured) |
| Before/after sheets against F06-P (catalog, menu, setup, characters, settings, statistics, match, results, lobby) | 60 |

Fallbacks:
- every brand consumer keeps its previous look when its file is missing;
- the catalog's A1 slot still takes precedence over the provisional cover;
- the unit test keeps the slot paths in step with the files.

The only 404s seen are the pre-existing `public/website/resolve` calls at login. Founder Preview stays off: no change in
this phase touches the server access mode (`apps/api/src/games`).

Result types:
- Chromium figures are emulation;
- WebKit figures are emulation with software raster;
- no physical-device result is claimed.

## 9. Pending and Founder Preview

- Physical iPhone and Android checks: framing cost, logo crispness at real DPR, sheet header under real scrolling.
- Production certification: VPS WebSocket proxy, unchanged from F06-P.
- Art deliveries A05-A10 per the inventory. The catalog cover remains provisional until A05.
- **Founder Preview: off.** Brand, catalog, header and performance blockers are closed in emulation. It stays off until
  the physical-phone checks and the production proxy are done; enabling it is the owner's decision.

## 10. Commits

| Commit | Change |
|---|---|
| `6ec67488e` | Phone sheet header: opaque fill, no gap |
| `61be86ec8` | Brand pack import, pinned files, test |
| `759858027` | Brand in menu, HUD, results, statistics, provisional catalog cover |
| `a59b5cdf7` | Framing hysteresis, lab framing switch, WebKit A/B script |
| `c5e22a6ee` | Header fill matches the glass (dark, POS, game dialog) |
| `8be911139` | Transfer and memory script |
| `4ed4d5761` | Short landscape menu hides the cast row so both actions fit |
| `a36cf4360` | Comparison script arguments |
| `c0e057017` | Art inventory: brand pack and A05-A10 |

## 11. Decisions and limitations

- **Logo.** The pack's logo is an emblem (about 1.06:1), not the 8:3 wordmark the inventory first specified. The game
  uses the emblem in the menu and the compact logo where height is short. Neither is redrawn.
- **Short landscape views.** The character row is hidden there, so both play actions stay above the fold; the logo
  carries the brand.
- **Catalog cover.** The cover is provisional CSS by design. It is labelled as such in the DOM and steps aside as soon as
  A05 files exist.
- **WebKit fps.** fps in headless WebKit is bounded by software raster and swings about 3 fps between runs. The decision
  rests on the per-frame cost, which is comparable.
