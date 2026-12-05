CREATE TABLE runtime_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;

-- Downloaded data: rebuildable from the instance. Scoped by company.
CREATE TABLE catalog_item(
  company_id TEXT NOT NULL, id TEXT NOT NULL, sku TEXT NOT NULL, barcode TEXT, name TEXT NOT NULL, name_norm TEXT NOT NULL,
  price_minor INTEGER NOT NULL CHECK(price_minor >= 0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), rev INTEGER NOT NULL,
  PRIMARY KEY(company_id, id)
) WITHOUT ROWID;
CREATE UNIQUE INDEX catalog_sku ON catalog_item(company_id, sku);
CREATE INDEX catalog_barcode ON catalog_item(company_id, barcode);
CREATE INDEX catalog_name ON catalog_item(company_id, name_norm, id);

-- Cursor and data commit in the same transaction: the cursor is never ahead of what was written.
CREATE TABLE sync_cursor(company_id TEXT NOT NULL, resource TEXT NOT NULL, cursor TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(company_id, resource)) WITHOUT ROWID;

-- Local authoritative history. Append-only, hash-chained, payload sealed. NOT disposable.
CREATE TABLE journal(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, op_id TEXT NOT NULL UNIQUE, device_id TEXT NOT NULL, instance_id TEXT NOT NULL,
  company_id TEXT NOT NULL, app_id TEXT NOT NULL, actor_id TEXT NOT NULL, op_type TEXT NOT NULL, contract_version INTEGER NOT NULL,
  grant_serial INTEGER NOT NULL, payload BLOB NOT NULL, payload_mac TEXT NOT NULL, local_at INTEGER NOT NULL, clock_high_water INTEGER NOT NULL,
  restore_epoch INTEGER NOT NULL DEFAULT 0, prev_mac TEXT NOT NULL, mac TEXT NOT NULL
);
CREATE TRIGGER journal_no_update BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT, 'JOURNAL_IMMUTABLE'); END;
CREATE TRIGGER journal_no_delete BEFORE DELETE ON journal BEGIN SELECT RAISE(ABORT, 'JOURNAL_IMMUTABLE'); END;

-- Delivery state, separate from the immutable journal. LOCAL_COMMITTED is the existence of the journal row.
CREATE TABLE outbox(
  op_id TEXT PRIMARY KEY REFERENCES journal(op_id),
  state TEXT NOT NULL CHECK(state IN ('PENDING','IN_FLIGHT','ACKNOWLEDGED','RETRYABLE','CONFLICT','RECONCILIATION_REQUIRED')),
  attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, next_attempt_at INTEGER NOT NULL DEFAULT 0,
  remote_ref TEXT, acked_at INTEGER, updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX outbox_due ON outbox(state, next_attempt_at);

CREATE TABLE conflict(
  op_id TEXT PRIMARY KEY REFERENCES journal(op_id), code TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL,
  resolution TEXT, resolved_at INTEGER
) WITHOUT ROWID;

-- Synthetic reference domain: a development-only simulated receipt (no money, no stock, no folio).
CREATE TABLE sim_receipt(
  op_id TEXT PRIMARY KEY REFERENCES journal(op_id) DEFERRABLE INITIALLY DEFERRED, company_id TEXT NOT NULL, item_id TEXT NOT NULL, sku TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK(qty > 0), total_minor INTEGER NOT NULL, operator TEXT NOT NULL, created_at INTEGER NOT NULL
) WITHOUT ROWID;
