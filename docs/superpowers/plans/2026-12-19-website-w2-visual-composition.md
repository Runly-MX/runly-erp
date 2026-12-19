# Website W2: visual composition (plan)

Spec: `docs/superpowers/specs/2026-12-19-website-w2-visual-composition-design.md`.

- [x] Atlas 0.12.0 editor: composition utilities, structures, multi-selection, clipboard, group/ungroup, lock, rename, per-device hide and layer order, pro Capas panel, visual spacing box, conversion to elements, slot rules, Mis diseños panel. Verified: 2026-12-19 (Atlas vitest 346/346, eslint, vite build; commits 2297b71, 2925e93 in atlas-web-builder, unpublished).
- [x] ERP `website_composition` table, service and routes `/website/sites/:siteId/compositions*`, desktop client and SiteEditorScreen wiring (`compositions`, `clipboardScope`). Verified: 2026-12-19 (scripts/test-website-postgres.mjs 87/87 on a disposable PostgreSQL; landed in 9aa089c95).
- [x] Opt-in `RUNLY_ATLAS_EDITOR_ROOT` Vite alias for labs (never in release builds).
- [x] Disposable full-stack lab (`.e2e/website-w2-*.mjs`): W1 modes, mode change, store-block gating, publication, rollback, checkout following the active release, compositions isolation and permissions; three demo pages built with editor tools at desktop/tablet/mobile, saved, reopened, modified, previewed and published.
- [ ] Publish Atlas 0.12.0 to npm and bump the ERP pin (owner decision).
- [ ] `toElements` for the most used template sections (CtaBannerBlock, FeaturesSectionBlock, ServicesGridBlock).
