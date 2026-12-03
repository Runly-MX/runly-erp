# Runly Builder: Workspace Experience

Master document and source of truth. Plan for Phase 1: `docs/superpowers/plans/2026-12-03-builder-workspace-phase-1.md`.

## Context

RME3 and Module Builder Next are complete (models, relations, formulas, rollups, constraints, actions, automations, events, shared capabilities, COMPOSED pages, revisions, migrations, immutable artifacts) and the everyday performance work is published (reference `d7936207a89fa29710afb93349edfa9a48057795`, Developer Hub `60aa9ec`). The remaining problem is experience: the Builder kept ten horizontal tabs and many forms, cards and dialogs. This project turns it into one professional workspace coherent with Studio, Website and Runly UI. RME3 is not rebuilt; no server contract changes unless a blocking defect appears.

## Phases (exactly four, none added)

Each phase has deliverables, acceptance criteria and a verifiable state. Blocking defects are fixed inside their phase. Optional improvements go to the post-release backlog and never become completion requirements.

| Phase | Name | State |
|---|---|---|
| 1 | Workspace and Visual Foundation | Implemented 2026-12-03, see "Phase 1 status" |
| 2 | Data and Interface Designer | Implemented 2026-12-03, see "Phase 2 status" |
| 3 | Logic and Application Lifecycle | Implemented 2026-12-03, see "Phase 3 status" |
| 4 | Product Acceptance and Release | Implemented 2026-12-03, see "Phase 4 status" |

### Phase 1: Workspace and Visual Foundation

Deliverables: this document; Builder visual identity; redesigned project home; fullscreen workspace (top bar, grouped resizable navigation, content area, prepared inspector); application summary; existing editors integrated; responsive layout; mobile footer fixed; autosave preserved; performance measured; real-browser verification.

Acceptance: the ten horizontal tabs are gone as primary navigation; grouped, collapsible side navigation; one top bar holding save state, preview, validation and publication; no fixed footer on phones; cobalt identity in light and dark; no empty panels; summary derived from the existing definition; every previous capability reachable; no horizontal overflow; opening time within 10 % of the measured baseline.

### Phase 2: Data and Interface Designer

Data Designer: entity diagram, relations as connections (only real RME3 relations), pan, zoom and fit, selection, contextual inspector, field editing, formulas, rollups, uniques, checks, list alternative for phones and accessibility. Interface Designer: pages and views integrated with the existing COMPOSED designer, component tree and library, contextual inspector, forms, tables, record details, dashboards, navigation, responsive preview; better direct manipulation where the current contract allows. Reuse the existing designers and renderer; no new renderer or declarative format. The graph library is evaluated then and loaded on demand. Closing criterion: design and edit visually an application with related models, forms, views and pages without fragmented configuration.

### Phase 3: Logic and Application Lifecycle

Action designer, visual automations, conditions, variables, events, capabilities, connections, permissions, public links, revision history, semantic comparison, validation, migration plan, publication, compatible recovery, all presented inside the Workspace using existing services and designers. The automation engine semantics are not extended and no new MCP capability is required. Closing criterion: build, validate and publish an application through the new Workspace.

### Phase 4: Product Acceptance and Release

Visual acceptance, functional tests, accessibility, performance, compatibility, regression, publication of affected artifacts, documentation, manual update preparation. Reuse the synthetic application "Activos y mantenimiento" to verify related models, computed fields, forms, pages, actions, automations, permissions, revisions, publishing, import and export, and Runly Developer compatibility, on desktop, tablet and emulated phone. Physical-device checks stay conditions of acceptance where they were deferred.

## Visual identity (Phase 1)

Visible name: **Builder**. Icon: `Blocks` (lucide). Technical identifiers, routes, permissions, module keys and contracts are unchanged (`runly.core`, `/module-builder`, `core.modules.builder`).

Accent (semantic tokens in `components/builder/workspace/builder-workspace.css`, scope `.builder-ws`; portaled dialogs get the accent through `body.builder-ws-accent` while a Builder screen is mounted):

| Token | Light | Dark |
|---|---|---|
| Fill (primary button, `--brand-primary`) | `#2B64F0` | `#2B64F0` |
| Hover | `#2457D6` | `#2457D6` |
| Pressed | `#1E49B5` | `#1E49B5` |
| Foreground on fill | `#FFFFFF` | `#FFFFFF` |
| Text, icons, active nav | `#2457D6` | `#6B9BFF` |
| Focus ring | `#2B64F0` | `#6B9BFF` |
| Soft background | `#EAF0FE` | `#1B2742` |

Surfaces: light canvas `#F7F8FA`, panels white; dark canvas `#111318`, panels `#191C23`, secondary `#242831`. They map onto the existing `--background`, `--card`, `--muted`, `--border` tokens inside the scope, so every `@runly/ui` component follows without changes. Typography, radii and components stay those of Runly UI; the Home-only fluid shapes are not carried over. Flat fill for the active navigation row, no ring, glow or pill. No gradients or glassmorphism.

Contrast (WCAG 2.x, computed with `.e2e/builder-ws/contrast.mjs`): white on `#2B64F0` 5.02:1; hover `#2457D6` 6.16:1; pressed 7.85:1; `#2457D6` on the soft tint 5.40:1 and on the canvas 5.80:1; dark `#6B9BFF` on `#191C23` 6.30:1, on the soft tint 5.48:1, on `#111318` 6.86:1; muted text 6.96:1 light and 7.55:1 dark; dark border against panel 1.39:1. Distinct from the Core module colour `#0A7BFF` (Layers) and the brand orange; the accent is used only on the primary action, active navigation, focus and status indicators.

## Workspace architecture (Phase 1)

`ModuleBuilderEditor.jsx` still owns the single authoritative draft: one `definition` state, one debounced autosave, `draftVersion` optimistic concurrency with the conflict dialog, flush before preview, validation and publication, `beforeunload` guard, developer mode. The new components only present it:

- `WorkspaceShell` (layout, resizable and collapsible navigation, icon rail on tablet, sheet on phones, optional right inspector that renders nothing while it is `null`), `WorkspaceTopBar`, `WorkspaceNav`, `useWorkspaceLayout` (local layout preferences), `BuilderScope` and `builder-workspace.css`.
- `OverviewSection` (Resumen) and `ActionsSection` (Logic > Actions: the existing `EntityActionsPanel` per entity, same `entity.actions` data, nothing duplicated).
- Every section component is loaded on demand with `React.lazy`; hidden editors are not rendered.
- Fullscreen: `RunlyApp.jsx` treats `runly.core` `/module-builder/:id` as fullscreen (module sidebar hidden, the Runly top bar and authentication shell are the same).
- Layout exception: the workspace uses its own top bar and per-section `PageHeader`; there is no fixed footer.

### Navigation map and deep links

Section ids are the former tab ids so diagnostics keep working. URL: `/app/m/runly.core/module-builder/:id?section=<id>&item=<key>`. Sections are history entries (the browser back button walks them). `item` opens an entity in Data models, a page in Pages, an automation key in Automatizaciones, `entityKey.actionKey` (or `entityKey.+nueva`) in Acciones, and a pane in Versiones (`overview`, `revisions`, `plan`, `history`, `code`). `?tab=` is still read.

| Group | Section id | Label | Former tab |
|---|---|---|---|
| Aplicación | `overview` | Resumen | new, derived from the definition |
| | `general` | Configuración general | General |
| Diseño | `data` | Modelos de datos | Datos |
| | `forms` | Formularios | per-entity layout (Design button of an entity), now a section |
| | `views` | Vistas | Vistas |
| | `pages` | Páginas | Páginas |
| | `navigation` | Navegación | Navegación |
| Lógica | `actions` | Acciones | inside each entity in Datos; contextual access here |
| | `automations` | Automatizaciones | Automatizaciones |
| | `connections` | Conexiones | Conexiones |
| Administración | `permissions` | Permisos | Permisos |
| | `public` | Enlaces públicos | Enlaces |
| Publicación | `versions` | Versiones y publicación | Versiones |

Since Phase 2, forms have their own section (`forms`, Formularios) that edits the same per-entity layout; the Design button inside Modelos de datos still opens the original sheet. Validation and publication are top-bar actions plus the Versiones section.

## Post-release backlog (not requirements)

Inspector content for Phase 2; automation `item` deep link; compact summary charts; keyboard shortcuts for section switching; remembering the expanded entities per section.

## Phase 1 status

Complete with non-blocking limitations (2026-12-03). Acceptance in real Chromium on a production build: 32/32 checks. Unit: 5 navigation tests plus the developer-docs freshness test pass.

Performance (same stack, production build, cold cache, medians): editor open desktop 5027 to 5042 ms (+0.3 %), throttled phone 10825 to 10904 ms (+0.7 %), cold JS 2218 to 2136 KiB (-3.7 %), SPA list-to-editor 840 to 851 ms (+1.3 %). No regression above the 10 % threshold.

Limitations: Importar not exercised live (the E2E user is not platform owner); runly-web and Hub documentation syncs not run; no physical-device touch QA; the inspector is infrastructure only; no automation `item` deep link.

## Phase 2 status

Complete with non-blocking limitations (2026-12-03). Local commits, unpushed: Data Designer, Form Designer, Pages and Views workspaces, fixes (selected entity expands, field commands target their entity, page canvas scales to its pane, empty form sections are flagged).

Delivered, all on the existing draft, autosave, revisions and validation, with no server or RME3 contract change and no migration:

- Data Designer (`data`, diagram or list): entity nodes with fields, real relation edges (every RME3 relation is many-to-one), pan, zoom, fit, auto-order, keyboard moves, create entity and relation, contextual inspector reusing `EntityCard`, FieldSheet, formulas, rollups, uniques and checks. Positions are per-browser presentation preferences (`runly.builder.diagram.<moduleKey>`); phones default to the list.
- Form Designer (`forms`): field library with drag and a non-drag "+" path, layout canvas, keyboard reordering, inspector, live preview in desktop, tablet and phone widths; nothing is written until the user changes something.
- Pages: the existing COMPOSED `PageDesigner` fullscreen with component library, tree, inspector and device preview. Views: master-detail editor with the server preview. Navigation keeps its sortable list and real sidebar preview.
- Deep links `section` and `item` unchanged; older projects open without PATCH or changes (checked on three projects).

Acceptance in real Chromium on the isolated stack (4021/5291, E2E company, "Activos y mantenimiento"): 13/13 data and form checks, 10/10 page, view, navigation, save, validate, ZIP round trip and previous-project checks, 30/30 responsive checks (desktop, tablet 820, phone 390, light and dark: no horizontal overflow, no control covered by MirAI or the quick menu), and 3/3 publish checks: publish in the lab, installed app opens and matches the design, no console errors; the lab module was uninstalled afterwards. Screenshots and index: `.e2e/builder-ws/shots/phase2/` (git-ignored).

Performance (production build, same stack, cold cache, medians): editor open 5550 ms against 5559 ms for the Phase 1 build measured in the same session (the stored 5020 ms baseline drifted +10 percent because the fixture grew; the paired run shows no regression). Designers are lazy chunks: first entry to Data 385 ms, Pages 356 ms, Views 350 ms, warm 30 to 70 ms; autosave 2290 ms including the 1200 ms debounce (2200 before); heap 40 to 48 MB. The ~5 s figure is the application splash, not the Builder.

Limitations: diagram positions are not shared between browsers; Importar is not exercised live (E2E user is not platform owner), covered by a create-from-definition round trip; field hint, read-only and "main field" are not in the RME3 contract and were not invented; dragging from the field library is mouse-only (the "+" button and menus are the touch path); no physical-device touch QA; the compiler rejects an empty form section at publication but the Builder validation does not, so the Form Designer flags empty sections (a contract fix in `packages/module-engine/src/define-view.js`, for Codex in Phase 4); `docs/developers` needed no change because the module contract and API did not change.

## Phase 3 status

Complete with non-blocking limitations (2026-12-03). Local commits, unpushed: Automation and Action designers as master-detail sections, permissions showing required-by, Release Center, grantable services, automation key helper.

Delivered on the existing draft, autosave, revisions and compiler, without engine changes:

- Automatizaciones: list plus the existing canvas and inspector (triggers, conditions, steps, previous-step results, waits, loops, retries, tests and runs), deep link by automation key. Services not yet granted to the module are selectable when the publisher can authorize them (publishing is the consent).
- Acciones: master-detail over `entity.actions` (same data as Data), inline `ActionDesigner`, explicit save so invalid actions are never autosaved, associated automations (creating one also adds the link step, avoiding `AUTOMATION_ACTION_NOT_LINKED`), required permissions.
- Permisos: per-entity keys with "Acciones que lo exigen" and the module's own permissions; no RBAC change.
- Release Center (Versiones): status cards, panes (estado, revisiones, plan, actualizaciones, código instalado), blockers, pending changes, and a recovery panel that separates restoring a definition, restoring code, recovering data (not available: there is no data rollback) and publishing a new revision.
- Server: only an additive `grantable` flag in `module-capability-registry-service.js`. No shared package changed.

Acceptance in real Chromium on the isolated stack ("Activos y mantenimiento"): 8/8 logic checks, 6/6 lifecycle checks (revision, semantic diff, plan, validation, lab publish, installed runtime), 4/4 installed-app and restricted-user checks (403 on run action, builder and create), 1/1 restore, 48/48 responsive checks (desktop, tablet 820, phone 390, light and dark), no console errors. Evidence: `.e2e/builder-ws/shots/phase3/` and `matrix/index.json` (git-ignored). The lab module was uninstalled afterwards.

Performance (production build, same stack, cold cache, medians, against the Phase 2 build): editor open 5555 vs 5536 ms (+0.3 %), warm section entries 29 to 43 ms in both, canvas selection 30 vs 22 ms, autosave 2212 vs 2371 ms, heap 36 MB both, assets +0.1 %. First entry to Acciones and Automatizaciones is about 350 ms (47 and 91 ms in Phase 2), the same lazy-chunk Suspense fallback delay already accepted for Data, Pages and Views; a hover preload did not change it and was reverted.

Limitations: diagram positions are per browser; Importar not exercised live; the "Instalada" card keeps the version after the lab module is uninstalled (it reads `publishedDefinition`); the phone list pane takes a large share of the screen; no physical-device QA; first-entry lazy delay above.

## Phase 4 status

Complete (2026-12-03). Local commits, unpushed: 89bbd96a2, 0806d9a72, 107204417, c93ae79fd, 33c05f436, 2e3b6aa4a, 7c904e007. Handoff for Codex: `docs/superpowers/plans/2026-12-03-builder-workspace-phase-4-release-handoff.md`.

Defects fixed:

- Empty form section: the compiler layout validator now reports `LAYOUT_EMPTY_SECTION` with the path `entities[i].layout.tabs[j].sections[k].fields`, so Builder validation and publish agree (formerly `AME_INVALID_VIEW` only at publish). The Builder explains it in Spanish, opens Formularios and names the section. Detail layouts and legacy definitions are unchanged. Shared package touched: `@runly/module-compiler`.
- Installation state: `GET /module-builder/projects/:id` returns `installation` ({state installed|disabled|not_installed, status, version, hasBundle, installedAt}) read from the registry (`RunlyModule` plus `CompanyModule`). The Release Center shows Borrador, Última publicada, Instalada (real) and active code separately.
- Reinstall: publishing an unchanged definition after the module was uninstalled returned NO_CHANGES and did not reinstall; it now reinstalls.
- Phone list panes use less height; fullBleed sections have a screen-reader `h1`.

Grantable security review: selecting a service does not grant it. `grantable` appears only for administrators or holders of `core.modules.manage`. `publish-impact` returns an additive `serviceGrants {canGrant, willAuthorize, pending}` and the publish dialog names those services before consent. The server recomputes `canGrant` at publish: a publisher whose permission was revoked between edit and publish leaves the services pending; a tampered body grants nothing; other companies cannot see the project or its state; revoked grants deny later execution; no secrets in responses. Soft uninstall keeps grants; only hard purge revokes them.

Acceptance, production build and production-mode API, isolated stack, "Activos y mantenimiento": acc2-a 13/13, acc2-b 10/10, acc3-a 8/8, acc3-b 6/6, acc3-c 4/4, acc3-d 1/1, grants 9/9, state 8/8, import 8/8 (real UI import by a lab platform owner, restored afterwards; invalid ZIP rejected with AMBIGUOUS_ZIP_STRUCTURE; entities, actions and routes preserved; authorization not carried by the ZIP: granted 0, requested 2). Targeted server suites 133 pass, 0 fail, 3 skipped; compiler and engine 358 pass; lib 97 pass; lint exit 0. Evidence: 48 captures (12 screens, desktop and phone, light and dark) with an index, in the git-ignored `.e2e/builder-ws/shots/phase4/final/`.

Performance (production build, production API, same stack, cold cache, medians): editor open Phase 1 5555 ms, Phase 3 5572, Phase 4 5563 (+0.1 % vs Phase 1); JS 2136, 2143, 2143 KiB; autosave 2195, 2186, 2219 ms; heap 40, 40, 38 MB; long tasks 0; warm section entries 30 to 60 ms in all builds; pan/zoom 161, 182, 180 ms (+12 % vs Phase 1, absolute 19 ms, unchanged between Phases 3 and 4, runs overlap in range, below a frame). First entry to a section is about 350 ms since lazy sections were introduced (the accepted Suspense fallback delay). The editor open time is dominated by the Runly splash and session boot, not by Builder: it is equal across all three builds. The earlier 5027 ms figure came from a development-mode API and is not comparable with these production-API runs. No new optimization was made.

Limitations: no physical-device QA; diagram positions are per browser; import verified under a production-mode API with a renamed key (a development-mode API quarantines imported code through autoRepair); soft uninstall keeps grants; the harness scripts depend on fixture order; the pre-Phase 1 build was not rebuilt side by side (Phase 1 build used as baseline); runly-web, Hub, package publication and real-image tests belong to Codex.

## Builder Workspace: four-phase closure

All four phases are implemented locally and accepted in real Chromium on an isolated stack. There is no Phase 5; the post-release backlog above is not a requirement. Whether the candidate can be published and deployed is stated in the Codex handoff.
