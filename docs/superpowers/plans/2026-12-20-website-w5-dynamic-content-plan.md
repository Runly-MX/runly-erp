# Website W5 — Plan

Spec: `docs/superpowers/specs/2026-12-20-website-w5-dynamic-content-design.md`.

1. Consolidation W4: verify the exact 0.13.0 tgz (done), Hub normal suite (done), Hub integration website
   suites over the local Hub Supabase stack, adoption instructions for 0.13.0.
2. Atlas binding v2: `BIND_SOURCES`, `_bind` v2, `_showIf`, `text` spec type, typed values and formatting,
   `useScopePreview` + editor store slice. Unit tests. Commit.
3. Atlas editor: Datos inspector, preview record context, canvas/layer markers. Unit tests. Commit.
4. Atlas composed sections (cards and section families). Unit tests. Version 0.14.0, build, pack. Commit.
5. ERP public contracts: catalog list/detail/brands/related, blog manifest metadata and public blog endpoints.
   Contract tests (+ PostgreSQL disposable). Commit.
6. ERP blocks: collection engine, product collection v2, product detail template and its elements, post
   collection/detail/body, service collection. Candidate 0.14.0 catalogs and profile; interchange `text` type.
   Tests. Commit.
7. Hub: 0.14.0 candidate snapshot and isolated validator. Tests. Commit.
8. Lab: Aurum acceptance through the real editor (portada, colección, tarjeta desde cero, ficha, segunda
   colección con otra tarjeta, contacto/cita, blog con índice y plantilla), catalog change propagation,
   collection → ficha → variante → carrito, publish/restore/anonymous/isolation; Chromium and WebKit.
9. Review record, evidence package, cleanup.
