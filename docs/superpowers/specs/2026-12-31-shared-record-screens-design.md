# Shared record screens: lists, cards, records and sharing

Date: 2026-12-31
Status: Approved (visual proposal approved by the owner on 2026-12-31)
Plan file: docs/superpowers/plans/2026-12-31-shared-record-screens.md

## 1. Feature title

One shared set of record screens (list, cards, split view, record detail) for every module, piloted in `runly.fleet`.

## 2. Status

Approved. Delivered in phases; see the plan for what is done.

## 3. Context

Modules already share `RunlyTable`, `RunlyCrudView`, `RunlyDetail` and `RecordHeader`, but Inventory grew features the others never received, and cards and records show columns in declaration order instead of what matters.

## 4. Problem

- Cards and lists do not separate identity, status, problems and context: every remaining column gets the same weight.
- Status is a grey pill in cards although the table colours it.
- Record titles are buttons or `href="#"` outside Inventory, so Ctrl + click does not open a new tab.
- There is no standard way to share a record.
- Record pages repeat the same value, show empty sections at full size and give photos little room.

## 5. Goals

1. Each module declares what matters; shared components decide how it looks. No per-module card, table or detail components.
2. Every record opens in a new tab with Ctrl/Cmd + click, middle click or the browser menu, in every view.
3. Every record page has "Compartir": link, QR and, where the module supports it, public links without an account.
4. Problems that need action are visible in the list without opening the record.
5. Photos have a gallery with room, and files open in the existing viewer.
6. Inventory's list features become available to every module.

## 6. Non-goals

1. Odometer, fuel, mileage and trip log for vehicles (section 28).
2. New public pages for official modules; only modules with public resources offer links without an account.
3. Changing module colours, POS identity or public websites.
4. Replacing screens that are not record lists (calendar, boards, editors, chat).

## 7. User stories

- As a fleet manager, I want to see which units have an expired policy or no driver without opening each one.
- As any user, I want to open several records in tabs.
- As any user, I want to send a colleague the link of a record or show its QR.
- As an inventory user, I want large photos and quick access to files.
- As any user, I want to switch between table and cards, choose columns and act on several records.

## 8. UX requirements

Approved reference: the interactive proposal reviewed with the owner (Flota and Inventario on the same templates).

Declaration (TABLE `schema`, all optional; a module that declares nothing keeps today's behaviour):

| Key | Meaning |
|---|---|
| `card.subtitleFields: []` | Fields joined with spaces under the title; empty values are skipped |
| `card.facts: []` | Fields shown as label/value, in order (max 4). Without it, the remaining visible columns |
| `card.footer: { start, end }` | One field at each side of the footer: person or place, and identifier |
| `alerts: [{ field, equals \| in \| blank: true, label, tone }]` | Rules evaluated on each row; `tone`: `bad`, `warn` or `info` |
| column `type: "alerts"` | "Por resolver" column: first alert and +N. Hideable like any column |
| column `subtitleFields: []` | Second line inside the title cell |
| `options[].color` | Status colour, the same one in table, cards, list and record |

Rules:
- A field shown as title, subtitle, status, photo or footer is never repeated in the facts.
- Status is coloured text with a dot; colour is never the only signal.
- Default view: cards for records with photos, table for the rest. The last view chosen is remembered (already stored per table).
- Share dialog: what the link gives access to, link with copy, QR with download. The internal link states that it requires an account and permission.
- Record (phase 2): gallery beside identity, status, key facts and alerts; tabs Resumen, Fotos y archivos, Actividad, Relacionados; empty sections collapse into "Sin llenar".
- Split view (phase 3): list and record together from 1280 px; module sidebar with text, collapsible by an arrow.
- Controls `rounded-md`; texts in Spanish with accents; no uppercase labels.

As built (phase 2, 2026-12-31, Fleet):

- Record page: photo gallery hero, placeholder icon by record type, key facts with copy and filters, alerts with an action, derived tabs, blank fields in a "Sin llenar" row.
- Keys: DETAIL `hero`, `kpis`, `alerts`, `tabs` and `recordTabs`, documented in `docs/ai-context/rme3-runtime-capabilities.md`.
- Not covered by this note: collapsed empty sections, the related strip, Inventory and HR.

## 9. Routes/screens

No new routes. Phase 1 touches Fleet lists and records, generated module lists, and every screen that uses `RecordHeader`.

## 10. Data model

N/A. No tables or columns.

## 11. Prisma impact

None.

## 12. API contract

Phase 1: none. `GET /fleet/vehicles` already returns `insurance_status`, `driver_id`, `image_count` and `doc_count`.

## 13. SDK contract

None.

## 14. Validator contract

None in phase 1. When the Module Builder exposes `card` and `alerts`, its validators and `docs/developers/` change together.

## 15. Module manifest impact

None.

## 16. Navigation impact

Opening a record from a list adds a history entry, so the browser's Back returns to the list. Before, it replaced the entry.

## 17. Blueprint impact

Additive TABLE keys from section 8. Blueprints without them render as before, except for coloured status and real links.

## 18. RBAC/permissions

No new permissions. An internal link grants nothing: the API checks access when it is opened. Public links keep their current permission.

## 19. Multi-company behavior

Unchanged. An internal link opens in the recipient's active company; a record of another company shows "no encontrado".

## 20. Files/storage impact

None. The QR is generated in the browser.

## 21. Export/import requirements

Phase 4 moves Inventory's export dialog entry point (filters and selection) to the shared list; each module keeps its own export endpoint.

## 22. Audit log requirements

None for internal links. Public links keep their existing records.

## 23. Edge cases

- Record with no name: title falls back as today (`record-label.js`), never the id.
- Record with no alerts: no "0" and no empty space.
- Alert on a field the API did not send (`undefined`): no alert. Only `null` or an empty string count as blank.
- Row whose id is missing: no link, same as today.
- Records that open in a side sheet also have a URL: link and QR work the same, and opening one adds no history entry.
- Clipboard blocked: the link stays selectable and an error is shown.
- Long names wrap or truncate with the full text in `title`.

## 24. Risks

- Shared components reach many modules: additions are opt-in and existing tests must stay green.
- `RunlyTable.jsx` is over the 1000-line limit: it is split in phase 1, before adding to it.

## 25. Acceptance criteria

1. Ctrl + click on a vehicle, driver, policy or report opens a new tab in the three views.
2. A vehicle with an expired policy and no driver shows both problems in cards and table.
3. "Compartir" appears in the record pages of Fleet, Inventory, HR and Users, and the QR decodes to the record's URL.
4. Going Back from a vehicle returns to the list.
5. The policies list shows a status in every row.
6. No untranslated value or ISO date in the driver record.
7. A table without the new keys keeps its columns and order.

## 26. Verification plan

Unit tests for alert rules, card roles and share URL; existing `packages/ui` tests; lint; web build; Playwright screenshots of Fleet in light, dark and 390 px.

## 27. Rollback plan

Revert the phase's commits. There is no data or API change to undo.

## 28. Future enhancements

- Vehicle usage log as an optional feature of Fleet: odometer readings, fuel loads, mileage and trips.
- `card` and `alerts` editable from the Module Builder.
- Public pages for records of official modules.
