# Shared record screens — Implementation Plan

Spec: docs/superpowers/specs/2026-12-31-shared-record-screens-design.md

## Goal

Move every module to one shared set of record screens, starting with Fleet, without breaking modules that declare nothing.

## What is global, what becomes global, what stays

| Feature | Today | Target |
|---|---|---|
| Table / list / cards, columns, widths, page size, range selection, bulk bar | Global | Global |
| Remembered view, search, filters and selection | Global | Global |
| Open in a new tab | Inventory only | Global, phase 1 |
| Coloured status in cards and list | Nobody | Global, phase 1 |
| Alerts ("Por resolver") | Nobody | Global, phase 1 |
| Share (link, QR) | Generated modules, public links only | Global, phase 1 |
| Gallery record, tabs, collapsed empty sections | Nobody | Global, phase 2 |
| Copy and "filter by this value" in the record | Inventory | Global, phase 2 |
| Split list + record | Nobody | Global, phase 3 |
| Clickable status counters above the list | Inventory | Global, phase 4 |
| Folder tree beside the list | Inventory | Global, phase 4 |
| Export by filters or selection; deep-link filters | Inventory | Global, phase 4 |
| Customisable record view | Inventory | Global, phase 4 |
| Labels, custody, areas, components, guest access | Inventory | Inventory |

## Phase 1 — Lists, links and sharing

Verified: 2026-12-31 (unit tests, lint, web build, and a browser run on Fleet: new tab in the three views, Back, share link, decoded QR, 390 px)

- [x] Split `RunlyTable.jsx` (cell rendering to `RunlyTableCell.jsx`) below 1000 lines, no behaviour change.
- [x] `record-summary.js` (alert rules, card roles) with tests; `StatusPill` and `AlertPills`.
- [x] Cards and list use them; titles are real links.
- [x] `RunlyCrudView` `recordHref`; Fleet screens and generated page-mode modules pass it; Back returns to the list.
- [x] `RecordShareDialog` and `RecordHeader` `share`; public links move inside it.
- [x] Fleet declarations, status colours, policy status, driver record values, accents.
- [x] `docs/ai-context/rme3-runtime-capabilities.md`.

## Phase 2 — Record page

Gallery hero, placeholder by record type when there is no photo, key facts with copy, alerts with an action, tabs, collapsed empty sections, related strip. Fleet first, then Inventory and HR.

Verified: 2026-12-31 (ui, desktop, module-compiler and fleet tests; web build; browser run in the test company, light, dark and 390px)

- [x] Gallery hero: large photo, up to 5 thumbnails, "+N", viewer; square photo for people; compact icon when there is no photo.
- [x] Placeholder by record type: `hero.fallbackIcon` and TABLE `card.icon` accept a lucide name or a field map.
- [x] Key facts with copy and filter buttons (`hero.metaChips` and `kpis`, one per field, max 9).
- [x] Alerts with an action (`schema.alerts` with `action` and `covers`).
- [x] Tabs: Resumen, Fotos y archivos, Actividad, Relacionados, derived by section type.
- [x] Collapsed empty sections.
- [ ] Related strip.
- [x] Fleet first, then Inventory and HR.

## Phase 3 — Split view, module sidebar and one-line page header

Includes corner radii and button shapes from the approved proposal, and the floating chat button that covers row actions.

Gaps found in phase 2: gap above the page header; floating chat button covers content; HR/Users/Roles list titles are not links yet; large solid badges and nested boxes inside module components.

Verified: 2026-12-31 (ui and desktop tests; lint; web build; browser run in the test company at 1680, 1440 and 390 px)

- [x] Split view in Fleet and every page-mode `RunlyCrudView` screen with record links.
- [x] One-line page header, no gap under the top bar, `context` for useful labels.
- [x] Buttons and toolbar controls `rounded-md` / `rounded-sm`; POS and Home keep their shapes.
- [x] Chat bubble docked in the footer on desktop.
- [x] HR, Users and Roles list titles are links.
- [x] Split view in the Inventory, HR and Users detail screens (`RecordScreenSplit`) and in Fleet reports, whose list was empty. Roles left out: the screen edits permissions and a click could lose changes.
- [ ] Large solid badges and nested boxes inside module components.

## Phase 4 — Inventory features to shared components

Verified: 2026-12-31 (ui, desktop, module-compiler, fleet, inventory, HR and files tests; lint; web build; browser run on Fleet in the test company, light, dark and 390 px)

- [x] Status counters (`StatusCounters`, `schema.counters`); Inventory and Contacts use the same component.
- [x] Export by filters or selection (`schema.export`), Fleet lists.
- [x] Filters in the URL (`schema.urlFilters`); Fleet alerts open the filtered list.
- [x] Cover or profile photo and photo order from the record page (Fleet vehicles and drivers, HR, Inventory). Browser run on vehicles only.
- [x] A header menu with one action is a direct button.
- [x] Folder tree beside the list: `schema.folders`; HR (departments), Catalog (categories, subcategories included), Inventory and Files share the same tree.
- [x] Customisable record view (`useRecordViewDesign`): Fleet records and HR employees besides Inventory; only company admins edit it there. Uses the existing `company_detail_view` table.
- [ ] Photo drag on a touch device; cover choice on drivers, HR and Inventory in the browser.

## Phase 5 — Remaining modules, retire duplicated components

- [x] Catalog, Contacts and Purchases on the shared list, status counters and list-beside-record; duplicated stat card, document card and document columns removed. Verified: 2027-01-01 (browser at 1680, 1366 and 390 px, Purchases in both economic modes, unit tests, lint, web build).
- [x] Badges and status pills use soft tints everywhere; round counters stay round; lists open stacked on phones; `schema.defaultFilters` and column `text`. Verified: 2027-01-01 (unit tests, browser).
- [x] Breadcrumb picks the longest matching section (browser); contacts typed as supplier appear in Purchases suppliers (live API). Verified: 2027-01-01.
- [x] Ledger and Projects on the glass material: cards, register, summary, board, list, week, Gantt and overview; `Card` variants `solid` and `interactive` are glass everywhere. Verified: 2027-01-01 (unit tests, lint, web build, browser light and dark; 390 px for the account list, groups and board).
- [x] A task dropped at the top of an empty board column stays there (it used to go back). Verified: 2027-01-01 (unit test, browser both ways).
- [x] Record values are not broken across lines; a record without a photo keeps a small tile beside its title. Verified: 2027-01-01 (browser, 390 to 1918 px).
- [x] Calendar, Chat external inbox, Growth and Attendance. Verified: 2027-01-01 (eslint, 1951 ui+desktop tests, build:web; Calendar drag, menus and views in the browser. Lead detail and kiosk cards with data not yet seen on screen.)
- [x] Nested boxes in Fleet reports: parts, related records and costs are divided rows inside their section. Verified: 2027-01-01 (eslint, ui+desktop tests, build:web; not yet seen in the browser).
- [ ] Related strip ("Del mismo tipo") and touch checks on a real device.

## Phase 5b — Glass material pass

The first phases drifted to a flat, solid look. Runly is iOS-like glass, so the shared pieces were redone before continuing with more modules.

Verified: 2027-01-01 (ui and desktop tests; lint; web build; browser run in the test company: Fleet, Inventory, Users, Catalog in light and dark; HR, Contacts, Purchases, Ledger, Projects, Home and POS in light; Fleet at 390 px)

- [x] Glass cards over the module colour; headers turn to glass when content passes under them.
- [x] Larger cards, list rows, tables and counters; tinted box for records without a photo.
- [x] Photos dragged with the mouse in the record gallery and in the files tab, with a visible cue; order saved.
- [x] Menus with icons; right-click on a card or row opens its actions.
- [x] Shimmer skeletons shaped like the table, cards, side list and record page.
- [x] Photos too large for the image proxy show the original instead of a grey box.
- [ ] Long-press drag on a real touch device.

## Rollback Notes

Each phase is a small set of commits; revert them. Phase 4 adds `20270317000000_fleet_document_order` (new columns only); deploys must run it before the new API starts, and a code revert can leave it in place.

## Verification Gate

`node --test packages/ui/src`, `pnpm lint`, `pnpm build:web` (in apps/desktop), and screenshots of Fleet and Inventory (light, dark, 390 px) per phase.
