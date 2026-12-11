# File record links (Content Intelligence)

Status: approved by the owner 2026-12-10 (links to several records).

## Problem

A photo or scan often shows a serial number, asset number, plate or folio that
already exists as a record in some module (inventory item, vehicle, employee,
purchase, Builder module record). Today a file belongs to at most one record
(the module that uploaded it) and nothing connects the recognized text to the
records it names.

## Scope

1. A file can be linked to any number of records of any module, in addition to
   the record it already belongs to (that ownership does not change).
2. Suggestions: identifiers read from the file's recognized text and decoded
   codes (QR/barcode) are searched with the global record search; matches are
   offered with a "Vincular" action.
3. Manual linking: search any record by text from the file's panel.
4. The file panel (viewer side panel and detail panel) shows "Registros
   vinculados" with a link to open each record, and lets editors remove a link.

Out of scope for this phase: showing linked files inside each module's record
attachments panel (attachments are stored per module; needs a per-module
change), automatic linking without a person confirming, and links from files
without recognized text other than manual ones.

## Data

`runly_content.record_link` (raw SQL, outside the Prisma schema like the rest
of `runly_content`):

| column | notes |
|---|---|
| id | uuid v7 |
| company_id | FK company, cascade |
| file_id | FK file_asset, cascade |
| source | search provider source (e.g. `inventory`, `fleet-vehicles`) |
| module_key | provider module key |
| record_id | record id as the provider returns it (text) |
| title, subtitle, target | snapshot from the provider at link time |
| permission | the provider's read permission, checked on every read |
| created_by_id, created_at | audit |

Unique `(file_id, source, record_id)`; index `(company_id, record_id)`.

## API

All under the Content Intelligence router, company-scoped, file access through
the existing `authorized()` check (same rule as reading its text).

- `GET /content/files/:id/links` (files.assets.read): links whose provider
  permission the reader holds (admins see all).
- `GET /content/files/:id/link-suggestions` (files.assets.read): up to 6
  identifiers from the published text and codes; each searched with
  `runSearch` under the reader's permissions; items whose title, subtitle or
  badge contain the identifier; already linked records excluded.
- `POST /content/files/:id/links` (files.assets.update) `{ source, recordId, q }`:
  the server re-runs the search (`q`, that `source` only) under the caller's
  permissions and links only if the record is returned. The client never
  provides title, target or permission.
- `DELETE /content/files/:id/links/:linkId` (files.assets.update).

Audit entries `content.link` / `content.unlink`.

## Security

- No record data is stored that the linker could not read at link time.
- Reading filters by the stored provider permission, so a person without
  access to that module never sees the link title.
- Snapshot titles can go stale if a record is renamed; deleting a record leaves
  a link whose target answers "not found". Accepted for this phase.

## Verification

Unit test for identifier extraction; API smoke against the dev instance (link,
list, suggest, unlink); lint; browser check by the owner.
