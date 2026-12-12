# F05-B Ticket Designer - design and ADR

Status: approved for implementation by the F05-B brief (2026-12-12). Full report: `docs/RUNLY_COMMERCE_F05B_TICKET_DESIGNER.md`.

## ADR-F05B-1: templates are data over the existing receipt pipeline

Context. Receipts already flow as: immutable snapshot (sale, refund, cash close) -> receipt model -> layout v1
(`receipt-layout.js`, ported to `receipt.rs`, parity vectors) -> lines -> renderer (Windows GDI, ESC/POS, HTML,
text) -> F04-A/B queue and transports. The company receipt profile (business data, logo by hash) is synced to devices
and copied into each snapshot.

Decision. A template is an ordered list of blocks from a closed catalog with declarative properties and a closed set of
conditions. It replaces only the "model -> lines" step (`layoutTemplate` in JS, `layout_blocks` in Rust, parity vectors).
Everything else is reused unchanged: snapshots, profile, logo store, queue, routing, transports, reprint, UNKNOWN.

Layers, each owned by one piece:

| Layer | Owner |
|---|---|
| Authorized commercial data | the document snapshot (never recomputed) |
| Template (draft) | `PosReceiptTemplate` (server) |
| Published version | `PosReceiptTemplateVersion`, immutable (DB trigger), `sha256` of canonical JSON |
| Blocks and conditions | `receipt-template.js` catalog, mirrored in `receipt_template.rs` |
| Resources | company logo by content hash (`brand_asset`, append-only) |
| Resolution | `PosReceiptTemplateAssignment`: terminal > outlet > company > built-in layout v1 |
| Rendering | `layout_doc` -> existing lines -> existing renderers |
| Printer profile, job, transport | F04-A/B, untouched; a template never names a printer |

Consequences.
- No code, markup, URLs, printer commands or values can enter a template; custom text that looks like an amount or a
  protected label is refused in the browser, the server and the runtime.
- The untouched "Clasico comercial" design prints exactly layout v1 (asserted in tests).
- Each new document stores `{ templateId, version, sha256, name }` inside its hashed snapshot; reprints use that version.
  A device without that version prints layout v1 plus a visible notice; it never substitutes a newer template.
- Distribution rides the existing receipt-profile sync; the runtime verifies hash, validator and type for every entry
  and installs all or none.
- Hybrid Edge receives published versions in its signed bundle (read-only); a permanent Edge authors locally with the
  same service (documentConfig.configure).

Alternatives rejected. A free canvas or Runly Studio documents in the POS (would drag the Studio runtime into the
register and cannot guarantee protected fields); HTML templates (unsafe, not printable on ESC/POS); embedding the whole
template in every snapshot (larger snapshots, no benefit over immutable local versions plus the fallback notice).

## Scope

Document types with an engine: SALE, REFUND, CASH_CLOSE. Reserved contracts (validated as not available): QUOTE,
LAYAWAY, KITCHEN, LABEL, ADMIN. Labels keep the F04-D ZPL/TSPL templates; the Label Designer is a future extension.
