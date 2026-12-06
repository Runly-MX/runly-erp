-- F02-B: local sale preparation. Cart bodies (prices, totals, discounts) are AES-GCM sealed; only routing columns
-- and per-item reserved units (no money) stay in clear so reservations can be summed with an index.
ALTER TABLE catalog_item ADD COLUMN track_stock INTEGER;
ALTER TABLE catalog_stage_item ADD COLUMN track_stock INTEGER;

CREATE TABLE cart(
  cart_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, outlet_id TEXT NOT NULL, terminal_id TEXT NOT NULL, operator_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('DRAFT','SUSPENDED','READY_FOR_PAYMENT','CANCELLED')), version INTEGER NOT NULL,
  create_op_id TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, body BLOB NOT NULL, body_mac TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX cart_by_state ON cart(company_id, terminal_id, state, updated_at);

-- Units of an item held by a live cart. Rows exist only for DRAFT / SUSPENDED / READY_FOR_PAYMENT carts.
CREATE TABLE cart_reserve(cart_id TEXT NOT NULL REFERENCES cart(cart_id), item_id TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty > 0), PRIMARY KEY(cart_id, item_id)) WITHOUT ROWID;
CREATE INDEX cart_reserve_item ON cart_reserve(item_id);

-- Mutation ids already applied to a cart: a retry after a lost reply never double-applies.
CREATE TABLE cart_op(op_id TEXT PRIMARY KEY, cart_id TEXT NOT NULL, applied_at INTEGER NOT NULL) WITHOUT ROWID;

-- Stock quota the instance assigned to THIS terminal (F02-B). consumed_known only counts sales the server knows.
CREATE TABLE stock_quota(
  company_id TEXT NOT NULL, assignment_id TEXT NOT NULL, item_id TEXT NOT NULL, terminal_id TEXT NOT NULL, assigned INTEGER NOT NULL CHECK(assigned >= 0),
  consumed_known INTEGER NOT NULL CHECK(consumed_known >= 0), version INTEGER NOT NULL, expires_at INTEGER, installed_at INTEGER NOT NULL, PRIMARY KEY(company_id, assignment_id)
) WITHOUT ROWID;
CREATE INDEX stock_quota_item ON stock_quota(company_id, item_id);
