# Rich entity cards: final validation

Lab: `node scripts/verify-entity-cards.mjs` (disposable stack with real PostgreSQL, API and built frontend; never 4010/5173; no AI provider).
Synthetic fixtures only. Screenshots and the run report are in `shots/` (`report.txt`).

Covers: `GET /chat/entities/attachments` authorization (record permission, per-file visibility, area scope, accepted shares, company isolation,
revocation, client-supplied refs, relation is not access, OCR-only match excluded, deduplication), statements per request (no N+1),
latency, and the Home card in a real browser (desktop/phone, light/dark): main photo, counter, gallery, "Ver todas", "Ver todos", viewer on the
selected photo, navigation, PDF preview, real download, real `Abrir` link (Ctrl+click), scroll position, empty record.

Limits: compatible entities are inventory, contacts, employees and vehicles; contacts are exercised in the lab, employees and vehicles share the same code path.
`EntityReferenceCard` (chat and sidebar) is unchanged. A native `sourceEntityId` or `record_link` only names a candidate; every file is re-checked with the reader's files visibility.
