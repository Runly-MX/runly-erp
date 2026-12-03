# Builder Workspace, Phase 1: Implementation Plan

Spec: `docs/superpowers/specs/RUNLY_BUILDER_WORKSPACE_EXPERIENCE.md`.

## Goal

Replace the ten-tab Builder editor with a fullscreen workspace (top bar, grouped navigation, content area) and redesign the project home, keeping one draft, one autosave and every existing capability.

## Internal work blocks (not phases)

- **A. Baseline.** State architecture, navigation map, deep links, mobile footer reproduction, "before" screenshots, comparable timing.
- **B. Workspace.** Shell, top bar, navigation, existing editors lazy-loaded inside it, fullscreen route.
- **C. Home, summary, identity.** Project home, Resumen, Actions section, cobalt tokens.
- **D. Responsive, accessibility, performance, evidence.** Phone/tablet behaviour, footer, measurements, real-browser acceptance, developer docs.

## File map

Create: `apps/desktop/src/modules/runly.core/components/builder/workspace/{WorkspaceShell,WorkspaceTopBar,WorkspaceNav,OverviewSection,ActionsSection,BuilderScope}.jsx`, `useWorkspaceLayout.js`, `builder-workspace.css`; `lib/builderWorkspaceNav.js` and its test.

Modify: `screens/ModuleBuilderEditor.jsx` (presentation only; state, autosave and mutations untouched), `screens/ModuleBuilder.jsx` (home), `components/builder/BuilderProjectCard.jsx` (card and row), `EntitiesTab.jsx` (`focusKey`), `pages/PagesTab.jsx` (`initialKey`), `lifecycle/DraftConflictDialog.jsx` (footer wraps), `apps/desktop/src/app/RunlyApp.jsx` (fullscreen rule), `docs/developers/{automatizaciones,conexiones,enlaces-publicos,ia}.md` and the regenerated `packages/module-compiler/src/developer-docs.json`.

## Findings from block A

- `ModuleBuilderEditor` already keeps a single `definition`, one debounced autosave (1200 ms), `draftVersionRef` for optimistic concurrency and the conflict dialog. Tabs were unmounted when inactive, so only their local UI state (expanded entities, selected page) was lost on a switch; the definition never was. No lifting was needed.
- Mobile footer defect, reproduced on the old build at 390x844 and 360x640: the sticky footer's "Más acciones" button is covered by the global quick-menu button (`elementFromPoint` returns "Menú rápido"), and "Publicar" is 28 px high. Fix: the actions live in the top bar (44 px targets on coarse pointers, no fixed footer) and the content keeps bottom clearance for the global floating buttons.
- The manifest `fullscreenPaths` is read from the persisted module row, so the rule is applied in `RunlyApp.jsx` to work without a reseed.

## Verification

- Unit: `node --test apps/desktop/src/modules/runly.core/lib/__tests__/builderWorkspaceNav.test.js` (5 tests: parsing, search building, diagnostics coverage, counts).
- Static: `eslint` on every changed path; `node scripts/generate-module-developer-docs.mjs`.
- Real browser (Chromium via Playwright, isolated stack on ports 4021-4023 and 5291-5293, E2E company): `.e2e/builder-ws/acceptance.mjs`, 32 checks covering home, search, creation, all twelve sections, history, entity edit with autosave, reload recovery, panel collapse persistence, preview, validation, publish dialog, ZIP export, two-context draft conflict, return to projects, console errors, phone touch targets and hit-testing, sections sheet and overflow menu.
- Screenshots before and after for desktop, tablet and phone in light and dark: `.e2e/builder-ws/shots/{before,after}` (git-ignored).
- Performance (same production build recipe, same stack, cold cache): see the closing report.

## Out of scope for Phase 1

Phase 2 to 4 content, new dependencies, server contract changes, publishing packages, pushing, deploying.
