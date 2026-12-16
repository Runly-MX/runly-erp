# Commerce Pro (Entrega 3, F05) - design

Status: block 1 implemented and verified; blocks 2-4 specified, not implemented. Production and pilot: NO APTO (B3-19/S8 open).
Scope comes from the master plan, section 6 (commercial gaps) rows owned by F05 that Analytics did not close: waste, price lists / wholesale / promotions / bundles, import-export, scheduled reports. Quotes, layaway, customer credit and loyalty stay out of the program (plan: "posterior a F05, con spec" / "fuera del programa inicial").

## 1. Facts (verified in the repository, 2026-12-16)

- Stock has one write kernel (`catalog-commerce-stock.js`: `move`, locks, `reconcile`, idempotent commands) and a movement ledger with `source_type`. There was no waste type: shrinkage was a free-text "Merma o daño" preset of a manual adjustment, impossible to report or value.
- Prices: `catalog_product.price` + `PosOrderLine.unit_price` snapshot; tax per line (included/excluded). One line discount (`pos.discounts.apply`). The same price/tax arithmetic exists in JS (central/Edge, `pos-contracts.js`) and in Rust (`money.rs`, cart recalculation, projection to the register). A price rule therefore has to be evaluated identically in three runtimes.
- Costs, brand, minimum stock, valuation exist since F05-A (spec 2026-12-15, section 9).

## 2. Block 1 - Waste (mermas) [implemented]

- Contract: `POST /catalog/products/:id/stock-waste` (permission `catalog.inventory.adjust` or `catalog.products.update`, `Idempotency-Key` mandatory) `{ variantId?, outletId, quantity (exact, > 0, <= 3 decimals), wasteCode in EXPIRED | DAMAGED | THEFT | INTERNAL_USE | OTHER, note? }`. A waste is a `WASTE` movement (negative delta, `reason = wasteCode`): it exits the outlet balance through the same `move`, so it cannot dip below zero or into a terminal quota, it is idempotent by key, it is audited, and pieces stay whole.
- Report `GET /pos/analytics/waste` (+ CSV/XLSX export `report=waste`): date, outlet, product, brand, quantity, reason, note, who. With `pos.analytics.costs` also unit cost and value = quantity x cost effective on the movement date (never today's cost); movements without a known cost are counted apart, never valued as zero. Requires `pos.analytics.all` (consolidated stock).
- UI: "Registrar merma" dialog on the product stock tab (closed reason list; "Otro" requires a description); "Mermas" tab in Analitica with the period value.
- Tests: PostgreSQL oracle (stock 10 -> 8.5, repeated key exits once, over-stock refused, value 1.500 x 120 = 180.00 and a later cost does not move it, no value/totals without the costs permission, 403 without `.all`, export), real-stack E2E (2 x 30.00 = 60.00 in API and UI).
- Limit: waste does not touch terminal quotas (a register's delegated stock is part of the outlet balance and cannot be scrapped through this path until it is returned); movements created before this change keep their old source types.

## 3. Block 2 - Price lists, wholesale tiers, promotions, bundles [specified, not implemented]

Decision: one **price rule engine** evaluated in the same way by central/Edge (JS) and the register (Rust), with a **versioned rule set** shipped inside the existing catalog projection (the register never decides prices from data it was not given, and an offline sale freezes the rule version it used in the line snapshot, like `priceVersion` today).
- Tables: `catalog_price_list` (outlet or customer-group scope, priority, validity), `catalog_price_rule` (kind `TIER` quantity break | `PERCENT` | `AMOUNT` | `BUNDLE`, product/category/brand target, min quantity, validity window), version counter per company.
- Evaluation order and rounding: tier price first, then at most one promotion per line (best for the customer, tie by priority), then the existing manual line discount; tax after discount as today; exact decimal rounding identical to `line_totals`. Shared test vectors (JS and Rust consume the same JSON) are mandatory before any runtime reads a rule.
- Offline: rule set version in the projection; a sale stores `ruleSetVersion` + applied rule ids; central validates the applied price against that version when importing (mismatch = reconciliation, never silent repricing).
- Why not now: it changes the price arithmetic of four modalities and the register projection (schema bump + Rust migration + vectors). It needs its own hardware-free certification pass and must not be rushed inside the remaining budget of this delivery. Next exact action: write the shared vectors file and the JS engine behind a feature flag, then the Rust port.

## 4. Block 3 - Catalog import/export [specified, not implemented]

CSV/XLSX template for products (name, sku, barcode, brand, category, price, tax, unit, min stock, cost). Dry-run first (row-level errors, no partial commit), then apply in one transaction per 500 rows with idempotent per-file key; export reuses the analytics exporter (cap, formula neutralization). Cost columns need `pos.costs.manage`.

## 5. Block 4 - Scheduled reports [specified, not implemented]

An `runly.automations` action "send analytics export" (report, filters relative to the run date, format, recipients) that calls the same export service with the owner's permissions at run time (no stored data snapshots); no new scheduler.

## 6. Acceptance for the whole delivery

PostgreSQL oracle per block, shared JS/Rust vectors for block 2, real-stack UI journeys, no regression of `analytics-v1` (274 ms / 2.7 s / 64 ms baselines), and the standing rule: no push, publication, deployment or real migration.
