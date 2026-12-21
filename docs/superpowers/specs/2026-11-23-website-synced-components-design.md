# Website synced components (Phase 2B)

Status: stage 2B-1 implemented 2026-11-23 (engine only: `packages/studio-interchange/src/website-components.js`, Atlas `src/components/resolve.js` + `AtlasWebRenderer components`, no catalog change, no UI). Stages 2B-2 and 2B-3 pending. Follow-up of `2026-11-23-native-svg-media-design.md` and the Phase 2 items
"componentes reutilizables" and "sincronización entre páginas" of the KYNTRA evolution report.

## What exists today (verified 2026-11-23)

- Atlas "compositions": a saved selection is inserted as an **editable copy** (`src/templates/compositions.js`,
  compositions panel). Hub stores them (`runly_website_composition_*`, `hub.website_compositions`). A copy never
  follows later edits of its source.
- A Website document is a list of independent pages. The portable package stores one `pages/page-N.json` per page
  and a `theme.json`; the ERP draft stores one document per page. Nothing links a section on page A to one on page B,
  so a header or footer repeated on every page is edited N times.
- Phase 2A (done): theme tokens already cover color/font/size/radius/spacing/shadow; native icons and link states
  were added in Atlas (`IconElementBlock`, `src/icons/registry.js`).

## Problem

Sitewide pieces (navbar, footer, announcement bar, CTA band) must be edited once and update everywhere, while
each page can still override or detach them.

## Design

1. **Component definitions live at document level, not in pages.** A site document gains
   `components: { [componentId]: { name, section } }` where `section` is an ordinary Atlas section tree (same
   shape as a page block, no new block vocabulary inside it). `componentId` is a stable slug
   (`/^[a-z][a-z0-9-]{0,39}$/`), max 50 components, each at most the existing per-page block limits.
2. **Pages reference, never embed.** New block `ComponentRefBlock { componentId, overrides? }`.
   `overrides` is a flat map `{ [blockPath]: { prop: value } }` limited to text/image/link props, so a page may change
   a title while the structure stays synced. Anything else requires **Detach** (inline copy, link broken, one-way).
3. **Resolution is a pure function** `resolveComponents(document) -> pages with refs expanded`, run
   (a) in the Atlas renderer/editor canvas, (b) in the ERP release build, so published sites are static and carry no
   runtime lookup. Cycles are impossible by construction (components cannot contain `ComponentRefBlock`).
4. **Portable format.** Website template stays `formatVersion: 2`; a new optional inventory entry
   `components.json` (declared in the manifest inventory like `theme.json`) plus `ComponentRefBlock` in the
   builder catalog. Packages without it are byte-identical to today; readers that do not know the block already
   fail with `builder_unsupported`/`catalog_digest_mismatch`, so no silent loss.
5. **Hub MCP.** `runly_website_document_save` accepts `document.components`; `runly_website_contract` advertises
   `components: { max, refs: true }` only when the installed reader supports it (same pattern as `svg`).
6. **Editor UX (Atlas).** Selection -> "Convertir en componente" (name) replaces the selection with a ref;
   Inspector shows "Componente: <name>" with Editar componente (edits the definition; all refs update),
   Desvincular (detach) and the override fields. Deleting a definition that is still referenced is blocked and lists
   the pages.

## Phasing

- 2B-1 (done) `resolveComponents` on portable sections (interchange) and on Atlas Pages (renderer), definition validation, overrides by path, block-limit anti-amplification, tests in both. `ComponentRefBlock` is deliberately NOT registered yet: references are resolved before block lookup, so no catalog/digest change and no palette entry. Decisions fixed here: override path = `root/<slot>/<index>/...`; error codes `component_missing|component_id_invalid|component_override_invalid|component_ref_nested|component_limit|component_invalid`; expanded page must stay within 300 blocks.
- 2B-2 (done 2026-11-23) Portable `components.json` (optional inventory entry, reader expands before validating, writer omits it when unused so historical packages keep their bytes), Hub save/open/diagnostics/contract (`document.components`, byte-identical save->open->save), report `components[{id,name,uses}]`. **Deviation from the first draft:** ERP drafts have no site-level storage for components, so installing a template expands components into each page (`resolved`); live sync inside the ERP and release-time expansion move to 2B-3 together with the editor, where the storage decision (Prisma model vs draft metadata) is made. `ComponentRefBlock` stays out of the Builder catalog.
- 2B-3 (done 2026-11-23, unpublished) **Storage:** `WebsiteSite.draftIdentity.components` (no migration; shares the site draft revision, locking, idempotency and release snapshot), endpoints `GET|PUT /website/sites/:siteId/components` (PUT needs `expectedRevision`; removing a definition still referenced by a page draft is 409 `component_in_use`). **Publish:** release capture expands each selected page with the site components (published pages carry the expanded tree; unresolved reference blocks publication with 422 `component_unresolved`); the admin contract compares the expanded draft, so editing a component marks every page that uses it as changed. **Editor (Atlas, unpublished):** `syncedComponents` host adapter, Componentes tab, reference inspector with overrides, detach, edit-on-canvas mode, `ComponentRefBlock` exported (not in `baseBlocks`). **ERP desktop:** page editor wires the adapter (`useSyncedComponents`) and only activates when the installed Atlas exports `ComponentRefBlock`. Blog posts do not get components. Still open: a stale-page indicator beyond the existing changed flag, per-breakpoint overrides, component library across sites.

- 2B-4 (2026-12-21, local) **Templates install global compositions.** Built-in templates declare
  `components: { [id]: { name, page } }` (one-root Atlas documents, Atlas Next contract `components`) and their pages
  reference them with `ComponentRefBlock`. `applyResolved` installs only the ones the chosen pages reference, after
  the same image, conform, form and brand steps as the pages, into `draftIdentity.components`
  (`website-template-components.js`): an identical definition is reused (canonical comparison, jsonb reorders keys),
  a different one under a taken id installs as `<id>-2`, existing definitions are never changed, new ones need
  `website.site.update`, and a reference left unresolved fails with `component_unresolved` before anything is
  written. Existing sites are not migrated. The template preview passes the same definitions to the renderer.
  Atlas 0.15.0 candidate: the reference inspector offers **Sustituir por** (swap a page's reference for another site
  component; old overrides are dropped); hiding on one page is deleting the reference. Hub packages still expand
  their components on install (limitation, unchanged). Aurum is the first template on it (`aurum-announcement`,
  `aurum-header`, `aurum-footer`, `aurum-footer-compact`).

## Out of scope

Cross-site libraries, component versioning, per-breakpoint overrides, overriding structure.

## Verification

Round trip of SENDA and existing templates is byte-identical; a template with 3 pages sharing a footer exports,
re-imports and publishes one definition expanded three times; override and detach cases; hostile `componentId`,
oversized overrides and ref-to-missing-component fail closed with stable codes.
