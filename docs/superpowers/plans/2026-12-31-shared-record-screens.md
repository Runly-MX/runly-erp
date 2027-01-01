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
- [ ] Split view in the Inventory, HR and Users detail screens (they wrap `RecordSplitView` themselves).
- [ ] Large solid badges and nested boxes inside module components.

## Phase 4 — Inventory features to shared components

## Phase 5 — Remaining modules, retire duplicated components

## Rollback Notes

Each phase is a small set of commits; revert them. No migrations.

## Verification Gate

`node --test packages/ui/src`, `pnpm lint`, `pnpm build:web` (in apps/desktop), and screenshots of Fleet and Inventory (light, dark, 390 px) per phase.
