# Runly Bump F06-P: premium UX and art integration preparation (design)

Status: approved by the owner's F06-P brief (2026-12-09). Founder Preview stays off. No push, publish or deploy.

## Goal

Prepare Runly Bump Jelly World for the official F06-Art bundle ("Runly Bump Premium Master Bundle"):
- a technical asset inventory the art team can produce against exactly;
- readable play on phones;
- a responsive lobby;
- a reusable jelly UI foundation with integration points and fallbacks, and no provisional art;
- a shared games sound control;
- an attributable E2E cleanup.

## Approved decisions (owner)

- Founder Preview limits stay at 20 rooms.
- E2E cleanup only of records identified and verified as E2E. Never users, memberships, permissions or real data.
- A shared Runly Games volume control.
- Art Pack RC2.1 stays the official character source. No new characters, logos, covers or modes.
- The brand is "Runly Bump Jelly World". Crystal Islands is only the first arena.

## Design

### 1. Asset inventory

`docs/games/RUNLY_BUMP_ART_INVENTORY.md` is a standalone document for the art team, also shipped as a ZIP with reference
captures. For every asset it gives:
- id and screen;
- dimensions, aspect ratio and format;
- transparency and transfer budget;
- quality variants and integration path.

The integration paths are real: they are the slots of `apps/desktop/src/games/bump/brand.js`.

### 2. Camera (visual only)

`render/framing.js` computes a target view:
- the bounding box of the people still playing, plus the crystal and a body/badge margin;
- always inside the live tiles;
- clamped between "whole island" (today's view) and 1.7x;
- reserving the HUD band at the top and the touch controls at the bottom (safe areas).

Physics, collision radius and mode rules never change. The camera:
- eases toward the target (about 0.5 s);
- quantizes the target, so the cached tile layer is reused while nothing moves;
- with reduced motion, follows only the live tiles and snaps (no continuous drift);
- always keeps every person who is still playing in view.

### 3. Participant identification

Changes to the renderer:
- each player gets a ground plate: their shape filled under the Bumpy, with a thick color ring (shape + color + number,
  never color alone);
- the local player gets a double ring and a "Tú" tag;
- badges are tied to their Bumpy by a short stem, and pushed apart when they overlap (simple vertical de-collision);
- the name label follows the local slot online as well (today it assumes slot 0).

### 4. Lobby

The action row ("Estoy listo", "Iniciar", "Salir") is a sticky footer with a safe-area bottom inset, and the content
scrolls above it. Long names truncate with a `title`. Keyboard order is preserved.

### 5. Premium UI foundation (`bump.css`)

Jelly tokens as CSS custom properties, with a dark default and a light variant:
- `.bump-jelly` surface;
- `.bump-jelly-btn` with volume, highlight, and pressed/active/focus states;
- `.bump-jelly-card`, `.bump-jelly-badge` and `.bump-empty`;
- transitions that switch off with reduced motion.

`brand.js` declares the art slots (cover, menu backdrop, logo, panel material, effects, music). Each slot is `null`
until the bundle arrives, and every consumer has a CSS fallback. Nothing loads at Runly start.

### 6. Shared games sound

The existing `runly.mirai.sound.v1` preferences (`enabled`, `volume`, channels) gain `mix: { music, effects }`, both
0..1 with default 1. There is no second store.
- `createMiraiSounds` applies `effects` to game-channel sounds (Saltos).
- Bump and Orbit audio apply `volume x effects` live, including when the volume changes during play.
- A shared `GameSoundControls` (sound on/off, general volume, effects, and music only for games that declare it) appears
  in Bump settings and in the Runly Games catalog, which covers Orbit and Saltos.
- Nothing autoplays: the audio contexts are still created on a gesture.

### 7. E2E cleanup

`bump-e2e-cleanup.mjs` gains `--users <ids>`, the allowlist of E2E test identities. A record is removed only when it
can be attributed:
- results whose human participants are all on the allowlist;
- games notifications of allowlisted users;
- opt-ins of allowlisted users;
- the company games settings, only if last updated by an allowlisted user.

Anything else is reported as "not attributable" and kept. The record ids go to a git-ignored file; the documentation
holds only counts and filters.

## Verification

The tests run:
- unit tests for framing, de-collision, sound mix and cleanup attribution;
- F03 solo (both qualities, Orbit/Saltos regression, lazy load, focus), F04 multiplayer, F05 lobby and invitations, and
  the engine lab;
- before/after captures with the F06 capture script;
- contrast checks of the new tokens.

Mobile certification on physical phones stays pending.
