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

- [ ] Split `RunlyTable.jsx` (cell rendering to `RunlyTableCell.jsx`) below 1000 lines, no behaviour change.
- [ ] `record-summary.js` (alert rules, card roles) with tests; `StatusPill` and `AlertPills`.
- [ ] Cards and list use them; titles are real links.
- [ ] `RunlyCrudView` `recordHref`; Fleet screens and generated page-mode modules pass it; Back returns to the list.
- [ ] `RecordShareDialog` and `RecordHeader` `share`; public links move inside it.
- [ ] Fleet declarations, status colours, policy status, driver record values, accents.
- [ ] `docs/ai-context/rme3-runtime-capabilities.md`.

## Phase 2 — Record page

Gallery hero, key facts with copy, alerts with an action, tabs, collapsed empty sections, related strip. Fleet first, then Inventory and HR.

## Phase 3 — Split view, module sidebar and one-line page header

## Phase 4 — Inventory features to shared components

## Phase 5 — Remaining modules, retire duplicated components

## Rollback Notes

Each phase is a small set of commits; revert them. No migrations.

## Verification Gate

`node --test packages/ui/src`, `pnpm lint`, `pnpm build:web`, and screenshots of Fleet and Inventory (light, dark, 390 px) per phase.
