# MirAI Character and MirAI Play: technical art brief (Home 2.2 U2/U3)

Written for the person producing the final art outside the repository (for example with ChatGPT). It states what the code
already does and what it will load, so the assets can be dropped in without redesigning anything. No final art lives in
the repository yet; the current SVG body and the canvas rectangles are the working placeholders.

Decisions already taken: the game stays a Canvas 2D game (no Pixi, no Phaser); MirAI keeps an SVG body with a modular
asset catalog; no Rive or dotLottie for now; no generative AI inside the product.

## 1. Character (U2)

### 1.1 Format rules for every file

- One SVG per piece, **`viewBox="0 0 120 120"`**, square, no `width`/`height` attributes, no raster images, no external
  fonts, no `<style>`, no `filter`, no `foreignObject`, no scripts. The game loads the avatar as an `<img>` made from a
  data URI, which blocks anything external.
- Colors: the body takes the person's brand color through two tokens that the code already replaces:
  `var(--brand-primary, #7c3aed)` and `color-mix(in srgb, var(--brand-primary, #7c3aed) N%, white|black)`. Use them for
  anything that must follow the tint (orb, orbit); every accessory uses fixed colors.
- Strokes 2 to 3 units, round joins and caps, dark ink `#1f2340`, white highlight `#ffffff`. Same flat-with-highlight style
  as the orb (radial gradient plus a soft white shine); no outlines thicker than 3.
- Each piece must read at **40 px** (header) and **136 px** (game sprite at 2x). Test both.
- Group ids use the kebab names below (`<g id="hat-party">`), so the code can list them.

### 1.2 Body anatomy and anchors (current geometry, in viewBox units)

| Part | Geometry |
| --- | --- |
| Orb | circle center (60, 60), r 44 (top at y 16, sides at x 16 and 104, bottom at y 104) |
| Shine | ellipse (50, 34) rx 26 ry 13, white gradient 0.55 to 0 |
| Orbit, back | ellipse (60, 64) rx 56 ry 17, rotated -16 degrees, stroke 3, 45% brand over white |
| Orbit, front | arc `M8 79 A56 17 -16 0 0 112 49`, white, stroke 3 |
| Visor | rect x 30 y 47 w 60 h 32 rx 16, white gradient |
| Eyes | rects (45, 56) and (68, 56), 7 x 12, rx 3.5, ink; centers (48.5, 62) and (71.5, 62) |
| Mouth | `M54 72 Q60 76.5 66 72`, stroke 2.6 |
| Blush | ellipses (38, 72) and (82, 72), rx 6 ry 3.5, `#fb7185` |
| Spark | 4-point star around (93, 26) plus dot (107, 42) |

Anchors for accessories (design each piece to these and it will sit correctly):

| Anchor | Point | Used by |
| --- | --- | --- |
| `hat-base` | center (60, 20), the brim sits on the orb's top curve, usable width 50 | all 10 hats |
| `hat-zone` | free space above: y 0 to 20, x 20 to 100 | hats (nothing may be cut by the viewBox) |
| `eye-line` | y 62, centers x 48.5 and 71.5 | the 4 glasses (lens diameter about 20) |
| `mouth-top` | (60, 70) | mustache (drawn just above the mouth, width 22) |
| `neck` | (60, 100) | bow tie (width 26) |
| `ear-pair` | (16, 60) and (104, 60) | headphones (band over the top at y about 18) |
| `back-pair` | (20, 58) and (100, 58) | wings (behind the orb, spans x 0 to 20 and 100 to 120) |

### 1.3 Layer order (back to front), as the current component draws it

1. wings (back of the body) 2. orbit back 3. orb 4. shine 5. orbit front 6. visor 7. eyes, mouth 8. blush 9. spark
10. hat (the Santa hat is drawn last, on top of everything) 11. glasses 12. mustache 13. bow tie 14. headphones.
New pieces declare which of these slots they use; a hat never covers the eyes.

### 1.4 Piece lists to produce

- **Hats (10):** `party`, `santa`, `crown`, `tophat`, `cowboy`, `charro`, `grad`, `catrina`, `cupid`, `newyear`.
- **Glasses (4):** `round`, `shades`, `stars`, `mask`.
- **Extras (4):** `mustache`, `bowtie`, `headphones`, `wings`.
- **Holidays, already wired in `lib/miraiMoments.js`:** Christmas and Nochebuena (`santa`), Valentine's, 14 February
  (`cupid`), Day of the Dead, 2 November (`catrina`), Independence, 16 September (`charro`), New Year, 31 December and 1 January (`newyear`),
  birthday (`party`). `grad` has no date: it is only chosen by hand (the `/hat` command). A holiday piece can carry a small extra prop (confetti, petals, marigold) that
  must also fit inside the same viewBox and sit on the `back-pair` or `hat-zone` anchors.
- **Expressions.** Existing moods, driven by CSS on `mirai-eyes`, `mirai-mouth`, `mirai-blush`: `idle`, `happy`, `love`,
  `sleepy`, `wow`, `dizzy`. To add for the game: `sad` (eyes lowered, mouth inverted) and `defeated` (spiral or X eyes). Each
  is the same face group with its own eyes and mouth paths (same ids), so a mood is a swap of two paths, not a new body.

### 1.5 Deliverables

One folder: the SVG per piece (names above), one `sheet.svg` showing the body plus every piece on a labeled grid, and a
`README` with the palette. Accept when: it renders without external requests, passes the 40 px and 136 px legibility test,
every hat clears the eyes, every piece stays inside the viewBox, and `renderToStaticMarkup` plus a data-URI `<img>` draws it.

## 2. MirAI Play, the game "Saltos" (U3)

### 2.1 What the game is today (read from `lib/miraiGame.js` and `MiraiGame.jsx`)

A piano-tiles hopper. Platforms scroll down in four lanes; tapping the lane of the next platform makes MirAI hop to it.
Tapping a wrong lane, being pushed off the bottom, or standing too long on a crumbling platform ends the run.

| Constant | Value |
| --- | --- |
| Canvas | **360 x 520** logical px (drawn at the device pixel ratio) |
| Lanes | 4, each **90 px** wide, centers at x 45, 135, 225, 315 |
| Vertical gap between platforms | **108 px** |
| Platform | rounded rect **84 x 38**, radius 12, centered on the lane; the landing line is its vertical center |
| Target highlight | white outline 6 px larger, pulsing on the next platform |
| Crumbling platform | orange `#f59e0b`, appears after 12 s with probability 0.28, countdown from 1 s down to 0.5 s as time passes |
| Sprite | 68 x 68 px, feet 6 px into the platform top (`y - 19 - h + 6`); squashes up to 18 percent on landing |
| Hop | 0.15 s, quadratic ease-out, 46 px arc |
| Speed | 95 px/s plus 7.5 px/s per second, capped at 400 px/s |
| Combo | a landing within 0.45 s of the previous one extends the combo; every 4 chained adds 1 point |
| End reasons | `wrong`, `bottom`, `crumble` |
| Best score | `localStorage` key `runly.mirai.game.saltos.<user>` |

Hitboxes (for art alignment, they are logical, not pixel masks): platform 84 x 38; the player stands on the platform's
vertical center and counts as landed once the hop finishes. Nothing else collides.

### 2.2 Sprite and background list to produce

All as SVG or PNG at 2x (sprites 136 x 136 for the 68 px character; platforms 168 x 76). Transparent background.

- **Player:** the avatar frames `idle`, `hop-up`, `hop-peak`, `land-squash`, `fall`, `defeated`, in the current costume layers.
- **Platforms:** `normal` (tintable by the brand color), `crumble-0` (intact), `crumble-1`, `crumble-2` (cracked, the 3
  stages of the countdown), `crumble-debris` (4 fragments), `target-glow`.
- **Lane background:** a tileable `lane-a` and `lane-b` (alternating, 90 x 520), plus 2 parallax layers (`far`, `mid`) that
  scroll slower than the platforms. They may carry the Runly orbit motif; they must stay low contrast so the platforms read.
- **Effects:** `land-dust` (3 frames), `combo-spark`, `score-popup` background, `fall-trail`.
- **UI art:** start screen, game-over card and the "new best" ribbon (the text stays live in the product, only the frame is art).

### 2.3 Defeat animation proposal (about 700 ms) without touching the rules

Today, when `over` is set the canvas just stops. The rules module stays **pure**: no timers, no canvas, no animation state
in `miraiGame.js`. The animation is view-only state in `MiraiGame.jsx`:

1. The component notices `g.over` once (the `reported` guard already exists) and starts `view.defeat = { kind: g.over, t: 0 }`.
2. `step()` already returns the game unchanged once `over` is set, so no further collision or score event can occur during
   the animation. Score is read from the frozen game; nothing is counted twice.
3. `onOver(score)` (best-score save and the game-over card) is called once when the timeline reaches 700 ms, or at once
   when the person presses restart or closes (skip).
4. `prefers-reduced-motion`: skip the motion, show the `defeated` face and the card after 150 ms.

| Time | `wrong` (tapped a wrong lane) | `bottom` (pushed off the bottom) | `crumble` (platform gave way) |
| --- | --- | --- | --- |
| 0 to 120 ms | the tapped lane flashes red, MirAI shakes, face `wow` | platforms keep sliding, MirAI face `dizzy` | the platform breaks into the 4 `crumble-debris` fragments |
| 120 to 520 ms | MirAI drops with a spin, accelerating (gravity 2200 px/s2), `defeated` face | MirAI falls off the bottom edge | MirAI falls through with the debris |
| 520 to 700 ms | fade to the game-over card | fade to the card | fade to the card |

The art needed for it: `defeated` and `dizzy` frames, `crumble-debris`, a red lane flash overlay and a short `fall-trail`.

### 2.4 Acceptance for the final assets

- Sprites and platforms are drawn from the lists above with the stated sizes; swapping them in changes no rule.
- The 700 ms timeline has a test in `lib/__tests__` that proves the rules module is unchanged: after `over`, `step()` returns
  the same object and `score` does not change.
- Verified in a real browser at 390 px and 1440 px, and on a touch device before the phase is called complete (emulated
  Chromium alone does not count as the touch test).
