# Runly Bump F06-P plan

Spec: `docs/superpowers/specs/2026-12-09-runly-bump-f06p-premium-ux-design.md`. One commit per step, on main.

1. **Inventory.** `docs/games/RUNLY_BUMP_ART_INVENTORY.md` and `brand.js` art slots; ZIP for the art team.
2. **Camera.** `render/framing.js` (pure, tested), camera view override, renderer smoothing, tile cache keyed by view,
   safe-area insets from BumpGame.
3. **Identification.** Ground plates, local emphasis, badge stems and de-collision (pure layout helper, tested),
   `opts.me`.
4. **Lobby.** Sticky action footer, safe areas, long names.
5. **UI foundation.** Jelly tokens and components in `bump.css`; applied to the menu, panels and lobby; art slot
   fallbacks.
6. **Sound.** `mix` in the shared preferences, `GameSoundControls`, live volume in Bump and Orbit, the catalog entry;
   tests.
7. **Cleanup.** Attribution filters and tests; dry run; apply only attributable records; document.
8. **Validation.** Private API 4090 + web 5290; F03/F04/F05/lab regressions; after-captures with a comparison sheet;
   contrast; report `docs/games/RUNLY_BUMP_F06P.md`.
