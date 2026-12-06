# MirAI Character: first art package, experimental integration (Home 2.2 U2)

Package: `mirai-core-production-v1` (ChatGPT, 60 files). Status: validated and wired **experimentally**. The current avatar
(`MiraiAvatar.jsx`), the current wardrobe and the game are untouched; nothing in the Home imports the new code.

## 1. What was integrated

| Piece | Where | Notes |
| --- | --- | --- |
| Art files (50 of 60) | `apps/desktop/src/assets/mirai/core/` | 8 WebP 512, 8 PNG 136, 8 PNG 40, 6 SVG layers, 8 expressions, 10 WAV, `anchors.json`, source manifest. The 512 PNG (1.4 MB, same pixels as the WebP) and the preview JPG were left out on purpose. |
| Asset registry | `apps/desktop/src/lib/mirai/registry.js` | Pure. `register / registerPack / get / list / load`, lazy cached `load`, kinds: variant, layer, mood, hat, glasses, extra, holiday, effect, animation. |
| Legacy wardrobe | `lib/mirai/legacyPack.js` | The 10 hats, 4 glasses, 4 extras and 6 moods registered as `legacy: true`. `resolveRenderPlan` sends a slot to `MiraiAvatar` while it is legacy and to a layer as soon as a pack registers a real asset with the same id. |
| Core pack | `lib/mirai/corePack.js` | Vite-only, `import.meta.glob` lazy. Loaded by name through `loadArtPack("core")`. |
| Layer composer | `lib/mirai/compose.js` | Orders layers, prefixes every id (no gradient collisions between layers or avatars), `resolveTokens` bakes the brand color for data URIs. |
| Sound service | `lib/mirai/sounds.js`, `soundsBrowser.js` | See section 5. |
| Lab | `/app/mirai-lab`, `apps/desktop/src/app/mirai-lab/` | Registered only when `import.meta.env.DEV`; lazy. |
| Tests | `lib/__tests__/miraiAssets.test.js` | 6 tests (registry, compose, sounds). |

Adding a hat later is: drop the SVG, add one entry to a pack file. `MiraiAvatar.jsx` is not edited.

## 2. Package inspection

- **Formats**: PNG and WebP are RGBA with real transparency (about 59 percent of a 512 canvas is transparent). The artwork sits
  at x 31..480, y 69..442 of 512, centered. Same framing as the current avatar in a 120 box (x 7..113, y 16..104).
- **Colors**: the 8 required hex codes are all present and named. The rendered tones are visual approximations (the README says
  so). `amber` has an iridescent edge and `slate` is lighter than the flat original; both read as the right color.
- **Vector**: 6 layers and 8 expressions follow the brief's anchors. Orb r 43.5 (brief 44), visor 29.7/60.6 (brief 30/60), eye
  centers exactly 48.5/71.5 at y 62. No raster images, fonts, filters or scripts. Ids repeat across layers (`orb`, `shine`...),
  which is why the composer prefixes them.
- **Audio**: 10 mono 16-bit 44.1 kHz WAV, 0.19 to 0.92 s, peaks 0.14 to 0.21 (quiet, volume default 35 percent), start and end at
  zero amplitude (no clicks). Total 456 KB.
- **Missing, as the README states**: accessories, holiday art, game sprites, `sad` and `defeated` only as SVG expressions (no raster
  versions), no raster for any mood other than idle.

## 3. Anchor compatibility (measured, see lab and `anclaje-onion-*.png`)

| Check | Layered SVG | PNG / WebP |
| --- | --- | --- |
| Orb center and radius | (60, 60), r 43.5: matches | center matches, **radius about 40.5 (8 percent smaller)** |
| Visor | 29.7..90.3 x 46.7..79.3: matches | matches (x 30..90) |
| Eyes (48.5 / 71.5, y 62) | exact | matches within about 1 unit |
| Mouth, blush | matches | matches |
| `hat-base` (60, 20) | orb top 16.5: the brim sits on the curve | **orb top is about y 23: a hat drawn to the brief would float about 3 units** |
| Orbit ring | same ellipse | different ring (wider, double line); `back-pair` and `ear-pair` fall in different places |
| Layers / independent accessories | yes, 14-slot order from `anchors.json` | no: one flat picture, accessories can only be drawn on top |

No asset was scaled or distorted to force a match. The numbers above are what each file really is.

## 4. Recommendation

1. **Definitive implementation: layered SVG for everything that wears accessories** (Chat, Home companion, game sprite).
   It is the only option where hats, glasses, extras, expressions and any company color compose independently, it follows the
   existing anchors, and it is tiny (9 KB for the 6 layers plus 12 KB for 8 expressions).
2. **Use the PNG/WebP illustration only as a "hero" image** (login, empty states, onboarding, 136 px and above) in the 8 brand
   colors. It has the richest look but cannot take an arbitrary company color (the avatar today tints to any `--brand-primary`),
   has one expression and no accessory anchors.
3. **Do not replace the avatar yet.** The layered SVG looks close to the current avatar (a small gain in shading); the real
   gain is in the PNG, which does not fit the accessory architecture. The decision to move the visual identity belongs to the
   art direction once the next packs arrive. Until then `MiraiAvatar` stays and the registry resolves legacy slots to it.
4. If the PNG look is wanted everywhere, ask the artist for the **layered SVG to match that illustration** (orb r 44 and the same
   shading), rather than putting accessories over a flat picture.

## 5. Sounds

- **Format**: keep WAV for now. Safari and Chromium both decode PCM WAV through `decodeAudioData`; the whole set is 456 KB and
  is fetched one file at a time, only after the first play. There is no encoder in the repo (no ffmpeg) and adding one for 456 KB is
  not worth it. If later packs grow past about 1.5 MB, convert to AAC in `.m4a` (Safari and Chromium) and keep WAV out of the bundle.
- **Service** (`createMiraiSounds`): off by default, volume 35 percent, separate channels `character` (greeting, tap, success,
  celebration, error) and `game` (jump, land, combo, defeat, record), per-sound preview (works while off, still at the chosen volume), at most 3
  simultaneous voices and a 70 ms repeat guard, `dispose()` closes the context and frees decoded buffers, `AudioContext` is created
  only on the first play, which is always a click or key press. Preferences are on the device (`runly.mirai.sound.v1`); the existing game
  mute key `runly.mirai.game.muted` still silences the game channel.
- **Browser check** (Chromium): before any click: no context, 0 buffers, 0 WAV requests. After two previews: context created, 2 buffers
  and 2 files fetched. After 8 rapid clicks: voices capped at 3. After "Liberar recursos": 0 buffers, no context.
- The current synthesized game effects (`lib/miraiSound.js`) were not changed or replaced. Switching the game to these files is U3.

## 6. Performance

- Lab page weight on first view: the three renderers at 8 colors load 8 PNG 40/136 variants as needed (25 KB and 165 KB for all 8 sets) and
  the layer SVGs (21 KB). The 512 WebP set (1.0 MB, 128 KB each) is requested only when a size above 150 px is drawn.
- The Home does not import `lib/mirai`, the core pack or the sounds (checked with a source search), so opening the Home loads none of it.
- Size tiers: 40 px uses the 40 file, up to 150 px the 136 file, above that the 512 WebP. At 40 px the PNG is soft (it was drawn for 136);
  the layered SVG stays crisp at every size.
- Memory: the ten decoded sounds are about 0.9 MB of PCM in total, released by `dispose()`.
- Reduced motion: neither new renderer animates (the original animates through CSS that already honors `prefers-reduced-motion`).
- Not measured: low-end Android and Safari. Emulated Chromium only.

## 7. Adjustments needed in the next art deliveries

1. A **layered SVG that matches the illustration** (orb r 44 centered at 60,60, or tell us the new radius and we re-anchor), same shading.
2. If the PNG is kept: orb radius 44 in the 120 box (or publish its anchors: orb r, top y, `hat-base`), so accessories do not float.
3. Raster/vector `sad` and `defeated` for the game, and one raster per mood if the PNG is kept.
4. A 40 px version drawn for 40 px (thicker visor edge and eyes) instead of a downscale.
5. Accessories as one SVG per piece, `viewBox 0 0 120 120`, group id `<kind>-<name>`, drawn to the anchors in `anchors.json`.
6. Names in kebab case; the three file families (`character/`, `audio/`, `play/`) as in the sample manifest of `mirai-art-reference`.
7. Sound: add loudness normalization (peaks are 0.14 to 0.21) and loop-safe tails for any future ambient sound.

## 8. Specification for the following packs

Register in a pack file (`lib/mirai/<pack>Pack.js`) with entries `{ id, kind, anchor, order, load }`; `order` follows `anchors.json`
`layerOrder` (orbit-back 10, orb 20, shine 30, orbit-front 40, visor 50, mood 60, spark 90, then accessories). Add the pack name to
`PACKS` in `lib/mirai/index.js`. A hat with the same id as a legacy hat replaces it automatically; legacy ids stay until replaced.

## 9. Not done on purpose

U2 and U3 are not complete, no accessories were invented, the game still uses its synthesized sounds, nothing was pushed, published or deployed.
