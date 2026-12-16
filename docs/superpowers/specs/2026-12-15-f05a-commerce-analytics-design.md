# F05-A Commerce Analytics - design (Entrega 2)

Status: approved by the owner (continuous execution, Entrega 2). Implementation follows in the same delivery.
Scope: Runly POS analytics over the existing commercial ledger. No new ledger, no analytical store, no new infrastructure.

## 1. Facts that shape the design (verified in the repository, 2026-12-15)

- A **confirmed sale** is a `pos_order` with `status IN ('PAID','REFUNDED')` and `paid_at` set. Its date is `paid_at`
  (the commercial date; offline sales import with their original `paid_at`, never the sync time).
- Line amounts: `pos_order_line.total_amount = (qty*unit_price - discount_amount) + tax_amount`. Prices are tax-exclusive in
  the line contract, so `net = total_amount - tax_amount` and `gross = net + discount_amount` (robust whatever the pricing mode).
- Quantities are `Decimal(12,3)` with `quantity_unit` per line (contract `exact-v1`). Quantities are only ever summed inside one unit.
- A **return** is a `pos_refund` with `pos_refund_line` rows (`subtotal_amount`, `tax_amount`, `amount`). A **cancellation** is a
  `pos_sale_cancellation` row; its `refund_id` points at an internal `pos_refund` that only compensates money and stock.
  That refund is classified as a cancellation and is NEVER counted as a return. Refunds with no lines (deposit refunds on
  open orders) are not sales movements and are excluded from sales metrics.
- Payments: `pos_payment` (`CAPTURED`) per method; money back: `pos_refund_payment`. Cash: `pos_cash_movement` kinds
  `IN`, `OUT`, `WAITER_DELIVERY`, `REFUND_OUT`. Expected cash contract (same as `pos-recovery-sessions.js`):
  `opening + cash payments + IN - OUT + WAITER_DELIVERY - REFUND_OUT`.
- **No historical cost exists anywhere**: not on `pos_order_line`, not on `catalog_stock_movement`, not on `catalog_product`.
  Therefore cost, gross profit and margin are reported as `UNAVAILABLE` (coverage 0%) and never estimated from a current price.
  The API already shapes the contract (`cost.status`, `coverage`) so a later cost capture only fills values.
- The catalog has **no brand field**: "ventas por marca" is not offered (documented limitation, not faked).
- Outlets carry `timezone`; fallback `America/Mexico_City`.

## 2. Metric contract (`analytics-v1`)

All money is exact (PostgreSQL `numeric`, serialized as 2-decimal strings; no binary floats). Period = local calendar days
`[from, to]` in the outlet timezone. Events are dated by their own timestamp.

| Metric | Definition | Tax |
|---|---|---|
| grossSales | sum of line net + discount of confirmed sales dated in period | excl |
| discounts | sum of line discounts | excl |
| salesAfterDiscounts | grossSales - discounts | excl |
| tax | sum of line tax | - |
| salesTotal | salesAfterDiscounts + tax | incl |
| returns (excl / tax / total) | `pos_refund_line` of non-cancellation refunds dated in period (event date) | split |
| cancellations (excl / tax / total) | `pos_refund_line` of cancellation refunds dated in period (event date) | split |
| netSales | salesAfterDiscounts - returns.excl - cancellations.excl | excl |
| netTax | tax - returns.tax - cancellations.tax | - |
| netTotal | netSales + netTax | incl |
| transactions | confirmed sales dated in period | - |
| cancelledTransactions | cancellations dated in period | - |
| avgTicket | netTotal / (transactions - cancelledTransactions) | incl |
| collections | `CAPTURED` payments dated in period (by method) | incl |
| refundedCash | `pos_refund_payment` dated by refund (by method) | incl |
| cost / grossProfit / margin | `UNAVAILABLE` until historical cost is captured; never from current cost | - |

Semantics: returns and cancellations are deducted **in the period in which they happen** (movement basis), not in the period of
the original sale. Each return/cancellation row still shows the original sale folio and date. Detail reports state this.
Cash flow is a separate report (cash report); gross profit is never mixed with it. No net business profit is shown (no expenses).

## 3. API (`/pos/analytics/*`, company-scoped)

Common filters: `from`, `to` (YYYY-MM-DD), `outletId`, `terminalId`, `operatorId`, `categoryId`, `productId`,
`paymentMethodId` (sales that include a payment by that method; whole-sale amounts), `channel`.

- `GET /pos/analytics/overview` - KPIs for the period + previous equal period + per-day series + top products + by outlet/terminal/payment.
- `GET /pos/analytics/sales?group=day|week|month|hour|product|category|outlet|terminal|operator|channel` - grouped metrics, paged.
- `GET /pos/analytics/transactions` - sale list (paged, searchable) and `GET /pos/analytics/transactions/:id` document detail.
- `GET /pos/analytics/returns` and `GET /pos/analytics/cancellations` - separate document lists with reason, operator, outlet, terminal, original sale.
- `GET /pos/analytics/cash` - sessions: opening, cash sales, IN, OUT, deliveries, refund-out, expected, counted, difference.
- `GET /pos/analytics/inventory` - current stock (labelled as current), minimum stock, sold quantity in period per unit, no-sales products, delegated quota
  (shown as part of the central stock, never added to it).
- `GET /pos/analytics/profitability` - cost coverage (UNAVAILABLE today) per product/category/outlet.
- `GET /pos/analytics/export?report=...&format=csv|xlsx` - same filters, same rows, server-capped (50,000 rows) and written row by row.
- Every response carries `scope` (`kind: CENTRAL`, `generatedAt`, `pendingSync` from `pos_commerce_inbox` rows not yet applied,
  `partial` flag) and `contract: "analytics-v1"`.

## 4. Permissions (enforced in backend)

- `pos.analytics.read`: sales, transactions, returns, cancellations, cash, inventory.
- `pos.analytics.costs`: profitability and any cost/margin field (otherwise omitted / 403).
- `pos.analytics.export`: exports.
- `pos.analytics.all`: all outlets, terminals and operators. Without it every query is restricted to the actor's own
  operations (`created_by_id = actor`, sessions opened by the actor), including aggregates, filters, exports and details.
- Company isolation: every statement filters by `company_id` from the session; ids in filters are validated through the same predicate.

## 5. Modalities

- **Central**: full consolidated view (this delivery).
- **Edge permanent / hybrid, autonomous POS**: they read their own local store through their own local contract; they never download
  central history. The `scope` object is the shared language: `kind` (`CENTRAL`, `EDGE`, `DEVICE`), `lastSyncAt`, `pendingSync`, `partial`.
  The Edge/device report surface is closed under the limits in the delivery report (see its section on modalities).

## 6. Performance

Additive indexes: `pos_order (company_id, paid_at)`, `pos_refund (company_id, created_at)`. Date prefiltering uses the index with a +-1 day
window, then the exact local-day predicate. Aggregation is a single `GROUP BY` over a movements CTE per request; lists use keyset-free
`LIMIT/OFFSET` capped at 200. Measurement protocol and result are recorded in the continuity log.

## 7. UI

New `Analitica` entry in the POS navigation (`pos.analytics.read`): PageHeader, global filters with active chips and reset, KPI cards with
period comparison, evolution chart, payment/product/category/outlet/terminal breakdowns, report tabs (ventas, transacciones, devoluciones,
cancelaciones, caja, inventario, rentabilidad), tables with search/sort/pagination, skeletons, empty and error states, export menu.
Reuses `@runly/ui` (`StatCard`, `DataTable`, `DateRangeFilter`, `SegmentedControl`, `EmptyState`, `ErrorState`) and recharts already in use.

## 8. Acceptance

Synthetic fixture with an independently computed oracle (see `apps/api/src/routes/pos/__tests__/pos-analytics-postgres.test.js`):
fractional quantities and mixed units, several tax rates, discounts, split payments, partial and total returns, cancellation not counted
as return, a return in a later period, several outlets/terminals/operators, cash sessions, repeated sync import, timezone day boundary,
company isolation, permission matrix, aggregate vs. detail reconciliation, export parity.

## 9. Historical cost, brand, minimum stock, standalone register (completion, 2026-12-16)

**Inspection result.** No valuation method exists in the ERP: purchases do not feed catalog stock, and no sale, line or stock movement stores a cost. Smallest reliable method:
- `catalog_product_cost` is an append-only history (product, optional variant, optional outlet, currency, `effective_from`, source). It is the only place a cost is written by a person.
- A database trigger stamps `pos_order_line.unit_cost` + `cost_stamped_at` exactly once, when the order is PAID/REFUNDED, using the cost effective at `paid_at` (precedence: variant, outlet, latest effective date). Only known costs are stamped (unknown stays NULL). A stamped cost is immutable. Online, offline-imported, Edge-imported and consolidated sales are covered because the stamp is applied where the sale lands, so devices never receive costs. Re-running the stamp (sync repeated, backfill) changes nothing already stamped.
- Return/cancellation cost = original line `unit_cost` x returned quantity; a cancellation is never also a return.
- Profit = covered net revenue (excl. tax) - cost; margin = profit / covered revenue; `coverage` = covered / net revenue; `status` COMPLETE / PARTIAL / UNAVAILABLE. Unknown cost is never zero.
- Cost columns are only computed and returned with `pos.analytics.costs`; management (costs, brand, minimum stock, backfill) needs `pos.costs.manage`.
- Limits: manual history (no purchase-driven average cost); brand = current product brand; inventory value = current valuation.

**Brand / minimum stock.** `catalog_product.brand`, `min_stock`; reports by brand, low stock (`stock <= min_stock`), no sales, low rotation (`sold * 10 <= stock`), valuation. Delegated quota is part of the outlet balance and is shown, never added.

**Standalone register.** `Store::local_analytics` (Rust) applies the same formulas over the register's own sealed sales/refunds/sessions (integer cents), scope `DEVICE`; own operations unless supervisor; cost `UNAVAILABLE`; pending/unsynced operations and last acknowledgement reported; bounded scan declared when capped; no central history is downloaded.
