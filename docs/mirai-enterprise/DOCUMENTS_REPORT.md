# MirAI Document Intelligence and Business Reconciliation

Status: implemented and verified locally on 2026-12-14 (not pushed, no images, no deploy). No commercial AI call was made: every
check is deterministic, on real PostgreSQL with synthetic fixtures. This is NOT a real-model certification (see "Pending").

## What it is

One compact MirAI tool, `documents`, over a new service (`apps/api/src/services/doc-intelligence/`). It reads stored Runly files
(or the recognized text of a temporary Home attachment), keeps their structure, and compares them deterministically against other
documents, Inventory and Purchases orders. The model only picks columns and explains; Runly computes. Read and analysis only:
nothing here writes a business record, and the three held Purchases writes stay held.

## Existing services reused (nothing duplicated)

| Need | Reused |
|---|---|
| Authorization and file lookup | `createFilesService.getById`, `createMcpAccess` (company, permission, module) |
| Sheets, CSV, PDF layout tables | Home attachment readers (`inspectAttachment`, sheet worker keeps zero-padded and lossy identifiers) |
| OCR | Content Intelligence published result only (`content.result`); no OCR is run here |
| Temporary attachments | `runly_content.temp_job/temp_page` (owner, session and expiry checked in SQL) |
| Persistence of sources and results | the intelligence store (`mcp_state`), bound to owner + company + `mirai:<conversation>` through `miraiBinding`; TTL 45 min |
| Inventory | Home query service: `compareSerials`, `service.authorize`, `inventory.custom.scopeOf` (area scope) |
| Purchases | `purchase_order` and `purchase_line` through `purchases.order.read` plus module access |
| Viewer, cards, downloads | Rich entity links, `@runly/ui` `DataTable`, `saveBlob`; no new viewer |

New code: exact decimal arithmetic, serial normalization, the reconciliation engine, the DOCX table reader, the export builders, the
service, the tool, two routes, the Home card, and the capability-administration rows.

## Formats (real support, measured by the lab)

| Format | Method | Tables | Serials | Limits |
|---|---|---|---|---|
| XLSX | sheet reader | yes (first sheet; more sheets flagged `MORE_SHEETS_NOT_READ`) | text kept; lossy columns flagged `LOSSY_IDENTIFIER_COLUMNS` | 10 MB, 10 000 rows (`SHEET_TRUNCATED`) |
| CSV | sheet reader | yes | leading zeros kept | same |
| DOCX | own safe reader (JSZip, entry and size limits, DOCTYPE/ENTITY refused) | yes; merged cells are not expanded | exact text | same |
| PDF with text | layout reader | approximate, always marked `approximate` | exact text | rebuilt tables are candidates, not facts |
| PDF scanned | published Content Intelligence OCR only | none: identifier candidates (`candidato`) with page and line | candidates | without published OCR the source is `pending_processing`; nothing is invented |
| JPG, PNG, HEIC | published OCR only | identifier candidates | candidates | same as scanned PDF |
| Fiscal XML (CFDI) | evaluated, not implemented | | | deliberately no fiscal module; a future structured source |

OCR text is never promoted to a table of facts: recognition is evidence to review.

## Capabilities (administered in Configuracion > MirAI e IA > Capacidades)

Five read families in the existing catalog, each OFF until the administrator (or `MIRAI_READ_MODULES`) enables it, checked on every call:
`runly.documents.read` (list, table, result), `.extract`, `.compare` (document against document), `.reconcile` (against Inventory or an order;
needs the order's financial data class), `.export`. Policies for instance and company are the existing ones; the company never exceeds the instance.
They are listed as "Documentos: ..." with status staged. The universal capability total is unchanged (335): they are not counted as new
universal capabilities. No write was added.

## Reconciliation engine

`reconcileTables(expected, observed, {keys, properties, equivalences, dedupe})`:
exact, normalized (case/trim), difference, missing, extra, duplicate and ambiguous (empty key); per-property differences for text, model,
quantity, price, amount, unit and currency with an exact decimal delta. Quantities are only compared when units match, amounts only when
currencies match; totals are kept per unit and per currency and never mixed. Tolerances and model equivalences exist only when the user states
them, and are echoed in the result (`rules`). Duplicates are preserved on both sides; deduplicating is an explicit flag. Serials: O/0, I/1, S/5
and B/8 are never folded; look-alikes and one-character edits surface as `pending_review` candidates, never as a match.

## Purchases and Inventory

* Purchases: `{purchaseOrder: 'OC-1'}` as expected side (partida, descripcion, cantidad, unidad, precio_unitario, importe, moneda, recibida,
  pendiente). Order status is shown, never changed; no invoice is linked and no receipt is registered.
* Inventory: the observed side is the user's authorized set. The result carries a scope note: it does not prove a piece does not exist elsewhere.
  No item is created or modified. Matched rows link to the real record.

## Continuity

Sources and results get conversation aliases (F1.., R1..) because the store keeps only a hash of each handle. A new version of a file
supersedes the previous one (`supersededBy`); comparisons against the old one are refused unless `allowSuperseded` is explicit. An unchanged
file (same content revision) is reused without parsing again; a source that was pending OCR is never reused as final. Every read of a result
revalidates the files, the order permission and the inventory authorization, so a revoked source makes the result unavailable.

## Experience

The MirAI answer carries only `reconciliations: [{alias, title}]`; the card reads rows through
`GET /chat/conversations/:id/mirai-documents/:alias` (filters Todas/Coincidencias/Diferencias/Faltantes/Sobrantes/Duplicados, search, pager,
candidates marked "no es coincidencia", "Abrir registro" real href) and exports through `.../export?format=xlsx|csv`. Exports keep
serials as text, include Resumen and Resultado, and neutralize cells starting with `= + - @`, tab or CR. The bare link is intentionally not
given to the model: the download needs the authenticated card button.

## Security

Document text is returned flagged `untrusted`; the tool has no write operation and no confirmation operation; the lab proves an
instruction embedded in a cell changes no record. Limits: 10 MB per file, 10 000 rows, 16 live rows per owner (shared with MCP), results 4 MiB.
Restricted files, other users, other conversations, other companies and disabled files are all refused.

## Evidence

`scripts/mirai-documents/lab.mjs` against PostgreSQL: 23 of 23 (S01-S18, S12b, P01-P04), report in
`documents-lab-report.json`. Measured with 5 000 rows per side: extraction 1.5 s for both files, comparison 0.3 s, +24 MB resident, 5.3 K characters
of model context in total, second extraction reused, 0 provider calls. `scripts/verify-documents-card.mjs` covers the card (desktop and phone,
light and dark); shots in `documents-card-shots/`.

Regressions on the final tree: chat, AI and document unit suites 734/734; MCP 121 passed, 27 skipped (unchanged); home conversations and validators
63/63; enterprise administration lab 19/19; Purchases lab 37 controls, 3 journeys, 0 failed; Purchases administration 10 checks; enterprise lab
passes; matrix `--check` unchanged at 335 universal capabilities; ESLint clean.

## Limitations (real)

* PDF tables are rebuilt from layout and approximate; OCR yields candidates only; DOCX merged cells are not expanded; only the first sheet of a workbook is read.
* Spreadsheets attached in Home live in the browser; the tool works from stored Runly files or the OCR text of temporary attachments.
* Only Home turns get the tool; the MirAI side panel is not wired.
* The 16 live rows per owner are shared with MCP: a long document session may need `release`.
* Fiscal XML, invoice-to-order linking and automatic receipts are not implemented (by scope).
* Result as a comparison side (ResultSet against document) is not implemented; documents, Inventory and orders are.
* Not certified with a real model.

## Pending: real-model certification (no credits spent)

Plan in `DOCUMENTS_CERT_PLAN.md`: nine journeys with SQL verifiers, to run only with explicit authorization on the Purchases cert-live harness.

## Git note

Worked in the shared checkout and committed only my own paths: a worktree needs its own node_modules and AGENTS.md forbids it without
authorization. The commit sits on top of the unpublished CIA01/CIA02 commits, so a later publication needs the same clean-candidate (plumbing)
approach as the Purchases release.
