# Runly Builder: Workspace Experience

Master document and source of truth. Plan for Phase 1: `docs/superpowers/plans/2026-12-03-builder-workspace-phase-1.md`.

## Context

RME3 and Module Builder Next are complete (models, relations, formulas, rollups, constraints, actions, automations, events, shared capabilities, COMPOSED pages, revisions, migrations, immutable artifacts) and the everyday performance work is published (reference `d7936207a89fa29710afb93349edfa9a48057795`, Developer Hub `60aa9ec`). The remaining problem is experience: the Builder kept ten horizontal tabs and many forms, cards and dialogs. This project turns it into one professional workspace coherent with Studio, Website and Runly UI. RME3 is not rebuilt; no server contract changes unless a blocking defect appears.

## Phases (exactly four, none added)

Each phase has deliverables, acceptance criteria and a verifiable state. Blocking defects are fixed inside their phase. Optional improvements go to the post-release backlog and never become completion requirements.

| Phase | Name | State |
|---|---|---|
| 1 | Workspace and Visual Foundation | Implemented 2026-12-03, see "Phase 1 status" |
| 2 | Data and Interface Designer | Defined, not started |
| 3 | Logic and Application Lifecycle | Defined, not started |
| 4 | Product Acceptance and Release | Defined, not started |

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

Section ids are the former tab ids so diagnostics keep working. URL: `/app/m/runly.core/module-builder/:id?section=<id>&item=<key>`. Sections are history entries (the browser back button walks them). `item` opens an entity in Data models and a page in Pages. `?tab=` is still read.

| Group | Section id | Label | Former tab |
|---|---|---|---|
| Aplicación | `overview` | Resumen | new, derived from the definition |
| | `general` | Configuración general | General |
| Diseño | `data` | Modelos de datos | Datos |
| | `views` | Vistas | Vistas |
| | `pages` | Páginas | Páginas |
| | `navigation` | Navegación | Navegación |
| Lógica | `actions` | Acciones | inside each entity in Datos; contextual access here |
| | `automations` | Automatizaciones | Automatizaciones |
| | `connections` | Conexiones | Conexiones |
| Administración | `permissions` | Permisos | Permisos |
| | `public` | Enlaces públicos | Enlaces |
| Publicación | `versions` | Versiones y publicación | Versiones |

Forms are the per-entity layouts designed inside Modelos de datos (the Design button of an entity); there is no separate Forms editor, so none is shown. Validation and publication are top-bar actions plus the Versiones section.

## Post-release backlog (not requirements)

Inspector content for Phase 2; automation `item` deep link; compact summary charts; keyboard shortcuts for section switching; remembering the expanded entities per section.

## Phase 1 status

Complete with non-blocking limitations (2026-12-03). Acceptance in real Chromium on a production build: 32/32 checks. Unit: 5 navigation tests plus the developer-docs freshness test pass.

Performance (same stack, production build, cold cache, medians): editor open desktop 5027 to 5042 ms (+0.3 %), throttled phone 10825 to 10904 ms (+0.7 %), cold JS 2218 to 2136 KiB (-3.7 %), SPA list-to-editor 840 to 851 ms (+1.3 %). No regression above the 10 % threshold.

Limitations: Importar not exercised live (the E2E user is not platform owner); runly-web and Hub documentation syncs not run; no physical-device touch QA; the inspector is infrastructure only; no automation `item` deep link.
