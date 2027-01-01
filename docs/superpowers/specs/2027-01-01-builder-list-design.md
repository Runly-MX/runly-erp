# Module Builder: lists and records with the shared design

Status: approved by the owner on 2027-01-01 (direction), details decided by the implementer.

## Problem

Official modules got cards with photo and status, clickable counters, alerts, folders and a record header. A module made
in the Builder gets a flat table with its first five fields, because `entity.list` has no editor (JSON or MCP only) and
does not know about the newer pieces.

## Decisions

1. **Designed by default.** An entity without `list` compiles with `suggestEntityList(entity)`: title, photo, status,
   readable columns, filters and status counters. Nothing is written to the definition. `list: {}` opts out.
2. **One declaration, two screens.** Alerts and icon live in `entity.list` and also feed the record header. A detail
   without its own header gets one from the list title, photo and status.
3. **New keys of `entity.list`:**
   - `counters`: a `select` field. Counts come in the list response (`meta.counts`), ignoring only their own filter.
   - `folders`: `{ field, title? }`, a same-module relation. Flat: one folder per target record, up to 100.
   - `card`: `{ icon?, facts?: up to 4 fields, footer?: { start?, end? } }`.
   - `alerts`: up to 6 of `{ field, label, tone: bad|warn|info, detail?, unless?: { field, in } }` with exactly one
     condition: `equals`, `in`, `blank: true`, `overdue: true`, `dueWithin: <days>`.
4. **Date conditions are evaluated by the renderer** against the local day, so an alert needs no job or stored status.
5. **Engine feature `listDesign` v1** is required only when one of the new keys is written, so older runtimes refuse the
   module instead of ignoring them. Modules relying on the default stay installable anywhere.
6. **Builder section "Listas"** edits all of it, with the production `RunlyTable` as preview over sample rows.

## Out of scope

Nested folders, a "no folder" entry, XLSX export from generated routes, alerts as list filters.

## Verification

Compiler and ui unit tests, generated SQL against Postgres when available, lint, web build, browser check of the section.
