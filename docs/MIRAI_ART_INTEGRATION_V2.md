# MirAI Modular V2: character and Saltos game (Home 2.2 U2 + U3)

Package: `mirai-modular-v2` (manifest `mirai-assets/1`). Status: integrated and live in Home, wardrobe and game. Not pushed, not published.
Builds on `MIRAI_ART_INTEGRATION_V1.md` (registry, sound service, lab).

## 1. What changed

| Area | Where | Notes |
| --- | --- | --- |
| V2 assets | `apps/desktop/src/assets/mirai/v2/` | Body (6 layers), 8 expressions, 10 hats, 4 glasses, 4 extras, about 26 game SVGs. No style, filter, image, script or href. |
| Manifest adapter | `lib/mirai/manifestAdapter.js` | Turns the manifest into registry entries and registers pieces under their legacy ids, so saved outfits keep working. |
| Pack | `lib/mirai/v2Pack.js` | Body and expressions eager (small); wardrobe and game art lazy. |
| Composer | `lib/mirai/compose.js`, `character.js` | Prefixes every svg id (no gradient collisions with several avatars or accessories); keeps the `mirai-eyes` / `mirai-spark` animations as CSS classes. |
| Renderer | `components/mirai/MiraiCharacter.jsx`, `lib/mirai/install.js` | `@runly/ui` `MiraiAvatar` delegates to it through `setMiraiAvatarRenderer`; `classic` prop keeps the old drawing (used by the lab). The ~15 call sites are untouched. |
| Visual states | `lib/mirai/visualState.js`, `useMiraiVisualState.js` | idle / listening / thinking loop; greeting (1200 ms), success (1000 ms), error (700 ms) play once. Nothing loops forever. |
| Confetti | `lib/mirai/confetti.js` | Own finite Canvas 2D burst (about 1.6 s, hard stop 2.5 s), reduced-motion aware. The endless Home confetti was removed. |
| Sounds | `lib/mirai/sounds.js` | Single service; the old `lib/miraiSound.js` (synthesized game effects) is deleted. Off by default, volume 35 percent, channels character and game, preview works while off. |
| Wardrobe | `app/home/MiraiColorDialog.jsx` | Sections Sombrero, Lentes, Extras, Color, Sonidos, live preview with the 8 expressions, Saludar and Celebrar. Opens with `/color` or `/vestidor`. |
| Game | `lib/miraiGameView.js`, `miraiGameArt.js`, `miraiGameDraw.js`, `app/home/MiraiGame.jsx` | `miraiGame.js` (rules) is untouched. |
| Lab | `/app/mirai-lab` (DEV only) | Classic vs V2 vs reference illustration, 8 colors, wardrobe grid, 10 three-accessory combos, 8 expressions, 6 states, sizes 40/64/76/136, anchors and onion overlay, sounds, confetti. |

## 2. Decisions

- **V2 is not assumed better.** It is the default because it composes with every color and accessory, but the lab keeps the classic one for comparison (`classic` prop).
- **Canvas Confetti library: evaluated, not added.** A 40-line finite Canvas 2D burst covers the need with no dependency and no lazy chunk.
- **`micro.svg` not used:** at 40 px the layered body reads fine.
- **WAV kept** (456 KB total, fetched one file at a time after the first play). Convert to AAC only if sound packs pass about 1.5 MB.
- **Game player = the composed avatar** with the current color and outfit, rasterized once per mood (idle, happy, wow, dizzy, defeated). The violet PNGs are not used.
- **Game rules unchanged:** collision, scoring and difficulty come from `miraiGame.js`. The view adds only presentation: 3 crumble stages, debris, parallax (far 9, mid 26 px/s tiles), particles, popups, target glow.
- **Defeat sequence:** 700 ms (150 ms with reduced motion): 0-120 ms hit, 120-520 ms fall, then fade; the card appears afterwards. The cause (wrong, bottom, crumble) selects the animation.
- **Pause:** P key, pause button, and automatically when the tab is hidden. `miraiSounds.dispose()` and art disposal run on unmount.
- Old key `runly.mirai.game.muted` still silences the game channel; turning the game channel on clears it.

## 3. Verification (emulated Chromium, private API and web)

- `node --test "apps/desktop/src/lib/__tests__/mirai*.test.js"`: 33 of 33 pass (registry, composition id uniqueness, lazy pieces, render plan, state machine, confetti, game view).
- ESLint on the touched paths: clean.
- `node scripts/verify-mirai-v2.mjs --shots=<dir>`: 27 of 27 checks. Home renders the V2 body and fetches no wardrobe piece or WAV on load; the wardrobe saves 3 accessories with unique ids; sounds are off by default and a preview fetches only its file; the game starts, scores, pauses, resumes, defeats, shows the record ribbon, restarts, toggles sound; game art is lazy; close and reopen give a fresh state; no console or page errors.
- Heap (`performance.memory`): 168.8 MB before the game and 168.8 MB after closing it.

## 4. Visual findings and adjustments for the artist

1. Hats are small at 72 px and below; the brim reads less than the classic hats. Make the silhouettes about 10 percent larger or thicker-stroked.
2. Wings are tiny and pale against light backgrounds; add a darker outline or more saturation.
3. A 40 px specific drawing is still pending (thicker visor edge and eyes).
4. Game platforms are tinted with the company color; the crumbling platform keeps its warm tone. Check contrast on very light brand colors.

## 5. Limitations

Only emulated Chromium was used. Not tested: Safari, physical touch devices, low-end Android. Frame rate was not measured; `performance.memory` is coarse. The defeat sequence was captured for the wrong-lane cause; bottom and crumble share the same timing code but were not captured separately. Reduced motion was verified in unit tests of `defeatFrame`, not visually.

## 6. Not done on purpose

U6 not started, nothing pushed, published or deployed, no migrations.
