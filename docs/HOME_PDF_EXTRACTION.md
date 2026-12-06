# PDF extraction (Home 2.2 U4a)

Verified: 2026-12-05 (synthetic corpus, `node --test apps/api/src/services/ai/__tests__/pdf-extraction.test.js`).

## What was wrong

`attachment-pdf-worker.js` joined pdfjs fragments with `join(' ')` in content-stream order. Producers rarely write
fragments in reading order, so columns interleaved and table cells ran together. It also stopped silently at 20 pages
and 12 000 characters in total and could not tell a scan from a digital page.

## What it does now

- `pdf-layout.js` (pure) turns positioned fragments into lines, splits two-column prose into column order (a title that
  spans both columns ends the band and stays in place), rebuilds regular tables as rows (`a | b | c`, flagged
  `approximate`) and keeps sideways text apart under `[Texto girado]`.
- Per page: `status` (`ok` / `low` under 30 characters / `empty`), `columns`, `tables`, `rotated`. Per document:
  `docKind` = `digital` | `scanned` | `mixed`. A page without text is reported, never invented; OCR for those pages
  belongs to the temporary Content Intelligence job (U4b), not to the API.
- Limits are parameters and are reported: `totalPages`, `pagesRead`, `truncated`. MirAI keeps its context cap
  (`readDocument(buffer, 'pdf')` = 20 pages / 12 000 characters, same `Página N: ...` shape); the Home asks for 100 pages and
  200 000 characters. Anything beyond that must go through a deferred job, not a bigger inline read.
- `cMapUrl` is now passed to pdfjs as a defensive measure. The corpus shows **no measured difference** (embedded fonts carry
  their own ToUnicode map), so it is not claimed as the cause of the old defects; predefined CJK CMaps could not be
  synthesised here and remain untested.

## Measured on the corpus (share of expected lines in the expected order)

| Case | old `join(' ')` | new | `pdftotext -layout` | `pdftotext` |
|---|---|---|---|---|
| two columns, interleaved stream | 0.54 | 1.00 | 0.50 | 1.00 |
| table drawn column by column | 0.00 | 1.00 | 0.00 | 0.00 |

`pdftotext -layout` (what the OCR worker uses for digital pages) keeps columns side by side, so it was not adopted for
reading order; the worker keeps it for indexing.

## Limits

Tables need at least 3 consecutive rows with aligned cells; merged cells, ruled-only tables without aligned text and
tables across columns are not reconstructed. Column detection handles two columns, not three or more or mixed layouts
inside a page. Text rotated by other than quarter turns is grouped by x and may read out of order. A scan with a hidden
text layer reads as digital.
