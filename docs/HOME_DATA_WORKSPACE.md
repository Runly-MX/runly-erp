# Home data workspace (Home 2.2 U5)

A sheet attached to the Home (Excel or CSV) opens four tabs under its preview. Everything is deterministic: no model, no
generative provider, no parallel analytics engine.

| Tab | What it does | Where it runs |
| --- | --- | --- |
| Explorar datos | Column types, questions in Spanish, filters, grouping with the Home 2.1 chart, copy, CSV | Browser (`lib/universal/data/dataset.js`) |
| Comparar con Inventario | Serial numbers against Inventory (Home 2.1, unchanged) | Server, permission-gated |
| Comparar con otro archivo | Two attached sheets by 1-2 key columns: in both, differences by field, only in one, repeated keys | Browser |
| Buscar en Runly | Values of a column searched in the sources the person may open (`GET /search`) | Server, permission-gated |

## Rules

- Cells stay the text the file shows. Leading zeros, long identifiers (16+ digits) and original dates are never rewritten;
  a number or date is parsed only to compute. An identifier column is never summed or averaged.
- Type inference (`identifier | quantity | date | text`) is shown per column and correctable. A quantity such as `1,234`
  or `12,5`, or a date such as `05/03/2024`, whose reading depends on the region is **not calculated** until the person
  confirms the format (es-MX `1,234.50` or `1.234,50`; day/month or month/day).
- The reader returns at most 5,000 rows, 50 columns and 10 sheets. A truncated sheet says so before any figure and every
  result computed on it is labelled as partial; comparison marks "only in one file" as possibly incomplete.
- Follow-ups use the plan on screen ("agrupa por departamento", then "solo Pendiente"). The context (`contextKey`:
  company + person + permission digest) is dropped, together with everything the Home read, when any of them changes.
- The lookup asks for confirmation with the exact number of searches, searches at most 20 distinct values with 3 results
  each, two at a time, and can be stopped. Nothing outside the person's permissions can appear.
- CSV export writes the text as shown. Excel strips leading zeros when it opens a CSV: import the column as text.

## Verification

- `node --test apps/desktop/src/lib/__tests__/dataset.test.js`
- `node scripts/verify-home-data.mjs --shots=<dir>` against the running dev servers (real CSV reader, real federated search).
