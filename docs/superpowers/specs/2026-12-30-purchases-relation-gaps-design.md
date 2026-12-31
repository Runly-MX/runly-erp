# Compras: missing relations, several invoices at once, direct MirAI phrases

Status: approved by the owner 2026-12-30 (points 1, 2 and 6 of the proposal). Spec and plan in one document.

## Problem

An invoice and its order can exist without being related, and nothing says so: the invoice's items never get the order.
The Home query "facturas sin orden" answers from the purchase case, not from the relation, so it hides exactly that situation.

## Rules (no AI anywhere)

- "The order of an invoice" is its `BILLED_FROM` relation to an order that is NOT cancelled. A relation to a cancelled order
  stays as history and does not block another one (same rule the item links already follow).
- Suggestion `RELATE`: live invoice without order + one live order, when
  1. `SHARED_ITEMS`: they share inventory items (item invoiced by it and purchased in it). Most shared items wins; a tie gives no suggestion.
  2. `SAME_CASE`: same purchase case and it is the only live order of that case.
  3. `SAME_SUPPLIER_TOTAL`: same supplier, currency and total (> 0), exactly one such order, without invoices, and that order matches exactly one invoice.
  The first rule that matches decides; other matching rules for the same pair are added as reasons.
- Suggestion `COMPLETE`: the invoice has a live order but some of its items have no live order (`MISSING_ITEMS`).
- Nothing is related without the person confirming. Items with another live order keep it.

## API (`runly.purchases`)

| Route | Permission | Result |
|---|---|---|
| `GET /purchases/relations/suggestions` | `purchases.relation.read` + read of both kinds (otherwise empty) | `{ data: { counts: { invoicesWithoutOrder, itemsWithoutOrder }, total, suggestions: [...] } }`, first 50 |
| `POST /purchases/relations/invoices/preview` `{ orderId, invoiceIds }` | `purchases.relation.manage` | `{ data: { order, invoices: [{ id, number, supplierName, order, items, willTake, keepOther }], willTake, keepOther } }` |
| `POST /purchases/relations/invoices` `{ orderId, invoiceIds }` (1 to 50) | `purchases.relation.manage` | `{ data: { related: [{ id, number, linked, skipped }], failed: [{ id, number, message }], linked, skipped } }` |

Suggestion: `{ key, kind, invoice, order, reasons: [{ code, count? }], items, willTake, differentSupplier }`; documents carry
`{ id, number, reference, economicMode, supplierName, total, currency, date }` with the documentary projection (no amounts).
Lists accept `withoutOrder=true` (invoices) and `withoutInvoice=true` (orders). No schema change, no migration.

## UI

- Invoices: view "Sin orden"; orders: view "Sin factura". Financial and documentary modes, only when the counterpart is enabled.
- "Relaciones por revisar": Compras Inicio (up to 5) and the "Sin orden" view (all). Each row says why, how many items take the
  order, warns when suppliers differ, and offers "Relacionar" (the existing confirmation) and "Ocultar" (this browser only).
- Order detail, "Relacionar factura": several invoices can be ticked; the dialog shows what changes before confirming.

## MirAI (no model call)

- "relaciona las facturas F-1, F-2 y F-3 con la orden OC-9": same action `purchases.invoice.relate_order`, one card.
- "qué falta por recibir de la orden OC-9", "de qué orden es la factura F-1", "qué inventarios tiene la factura F-1".
- "facturas sin orden" and "órdenes sin factura" (Home queries) use the relation rule above.

## Left out

Invoice XML, price and quantity differences, supplier defaults (points 3 to 5); checkboxes in the invoice table (the order dialog
covers it, also on phones); "estas 5 facturas" without folios; shared dismissal of suggestions.

## Verification

Unit tests of the rules and the parser; PostgreSQL integration (suggestions, tenancy, several invoices, cancelled order);
browser run on the disposable stack (`.e2e/purchases-relation-gaps.mjs`).
