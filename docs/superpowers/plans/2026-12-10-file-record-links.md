# Plan: file record links

Spec: `docs/superpowers/specs/2026-12-10-file-record-links-design.md`.

1. Migration `prisma/migrations/20270214000000_content_record_links` creating
   `runly_content.record_link`.
2. `apps/api/src/services/content-intelligence/record-links.js`:
   `extractIdentifiers(pages)` (pure) and `createRecordLinks({ prisma, authorized, result, search })`
   with `list`, `suggest`, `link`, `unlink`. Unit test for `extractIdentifiers`.
3. Routes in `apps/api/src/routes/content-intelligence.js`; search runs through
   `runSearch` with the static and Builder providers, tenant from the request.
4. SDK: `contentIntelligence.links / linkSuggestions / link / unlink`.
5. UI: `FileRecordLinks.jsx` inside `FileContentPanel` (viewer and detail):
   linked records, suggestions, manual search, unlink.
6. Verify: unit test, apply migration to the dev DB, API smoke, lint, web build.
