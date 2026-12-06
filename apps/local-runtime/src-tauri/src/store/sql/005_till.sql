-- F02-C: cash sessions, cash movements, confirmed sales, stock consumption, charge attempts and incidents.
-- Every amount lives in an AES-GCM sealed body; only routing ids, states and unit counts stay in clear.
-- Tables holding sealed blobs are rowid tables: random UUID keys in WITHOUT ROWID B-trees split pages on every insert.
-- Confirmed commercial rows are append-only: corrections are new compensating rows, never edits.

-- A paid cart is final. Widening the state CHECK needs SQLite's table rebuild (foreign keys are off during migrations).
CREATE TABLE cart_v5(
  cart_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, outlet_id TEXT NOT NULL, terminal_id TEXT NOT NULL, operator_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('DRAFT','SUSPENDED','READY_FOR_PAYMENT','CANCELLED','PAID')), version INTEGER NOT NULL,
  create_op_id TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, body BLOB NOT NULL, body_mac TEXT NOT NULL
);
INSERT INTO cart_v5 SELECT cart_id,company_id,outlet_id,terminal_id,operator_id,state,version,create_op_id,created_at,updated_at,body,body_mac FROM cart;
DROP TABLE cart;
ALTER TABLE cart_v5 RENAME TO cart;
CREATE INDEX cart_by_state ON cart(company_id, terminal_id, state, updated_at);
CREATE TRIGGER cart_paid_final BEFORE UPDATE ON cart WHEN OLD.state='PAID' BEGIN SELECT RAISE(ABORT, 'CART_PAID_IMMUTABLE'); END;
CREATE TRIGGER cart_no_delete BEFORE DELETE ON cart BEGIN SELECT RAISE(ABORT, 'CART_KEPT'); END;

CREATE TABLE till_session(
  session_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, outlet_id TEXT NOT NULL, terminal_id TEXT NOT NULL, device_id TEXT NOT NULL,
  opened_by TEXT NOT NULL, open_op_id TEXT NOT NULL UNIQUE, currency TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('OPEN','CLOSING','CLOSED','RECONCILIATION_REQUIRED')),
  opened_at INTEGER NOT NULL, closed_at INTEGER, closed_by TEXT, close_op_id TEXT UNIQUE,
  body BLOB NOT NULL, body_mac TEXT NOT NULL
);
-- One live session per terminal: a second open (another operator, a retry with a new id, a second process) fails here.
CREATE UNIQUE INDEX till_one_live ON till_session(company_id, terminal_id) WHERE state IN ('OPEN','CLOSING');
CREATE TRIGGER till_closed_final BEFORE UPDATE ON till_session WHEN OLD.state='CLOSED' BEGIN SELECT RAISE(ABORT, 'SESSION_CLOSED_IMMUTABLE'); END;
CREATE TRIGGER till_no_delete BEFORE DELETE ON till_session BEGIN SELECT RAISE(ABORT, 'SESSION_KEPT'); END;

-- OPENING, SALE, IN, OUT, CORRECTION_IN, CORRECTION_OUT (REFUND_OUT reserved for refunds, not enabled in F02-C).
CREATE TABLE cash_movement(
  movement_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, session_id TEXT NOT NULL REFERENCES till_session(session_id),
  kind TEXT NOT NULL CHECK(kind IN ('OPENING','SALE','IN','OUT','CORRECTION_IN','CORRECTION_OUT','REFUND_OUT')),
  op_id TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, body BLOB NOT NULL, body_mac TEXT NOT NULL
);
CREATE INDEX cash_movement_session ON cash_movement(session_id, created_at);
CREATE TRIGGER cash_movement_no_update BEFORE UPDATE ON cash_movement BEGIN SELECT RAISE(ABORT, 'MOVEMENT_IMMUTABLE'); END;
CREATE TRIGGER cash_movement_no_delete BEFORE DELETE ON cash_movement BEGIN SELECT RAISE(ABORT, 'MOVEMENT_IMMUTABLE'); END;

-- A confirmed sale: one per cart, one per attempt, one per folio, one per journal operation.
CREATE TABLE sale(
  sale_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, outlet_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES till_session(session_id), operator_id TEXT NOT NULL, cart_id TEXT NOT NULL UNIQUE REFERENCES cart(cart_id),
  attempt_id TEXT NOT NULL UNIQUE, op_id TEXT NOT NULL UNIQUE, series_id TEXT NOT NULL, folio_number INTEGER NOT NULL, folio_text TEXT NOT NULL,
  created_at INTEGER NOT NULL, receipt BLOB NOT NULL, receipt_hash TEXT NOT NULL, receipt_mac TEXT NOT NULL,
  UNIQUE(series_id, folio_number)
);
CREATE INDEX sale_by_time ON sale(company_id, created_at);
CREATE INDEX sale_by_session ON sale(session_id);
CREATE TRIGGER sale_no_update BEFORE UPDATE ON sale BEGIN SELECT RAISE(ABORT, 'SALE_IMMUTABLE'); END;
CREATE TRIGGER sale_no_delete BEFORE DELETE ON sale BEGIN SELECT RAISE(ABORT, 'SALE_IMMUTABLE'); END;

-- Payments of a confirmed sale (F02-C: one CASH payment; the shape allows split payments later). Append-only.
CREATE TABLE sale_payment(
  payment_id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sale(sale_id), company_id TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN ('CASH','CARD','TRANSFER')),
  body BLOB NOT NULL, body_mac TEXT NOT NULL
);
CREATE INDEX sale_payment_sale ON sale_payment(sale_id);
CREATE TRIGGER sale_payment_no_update BEFORE UPDATE ON sale_payment BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END;
CREATE TRIGGER sale_payment_no_delete BEFORE DELETE ON sale_payment BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END;

-- Units of the terminal quota a confirmed sale consumed. `synced` is the only column that may change, and only
-- forward, when F02-E learns the instance already counts it in consumed_known.
CREATE TABLE stock_consumption(
  sale_id TEXT NOT NULL REFERENCES sale(sale_id), company_id TEXT NOT NULL, item_id TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty > 0),
  synced INTEGER NOT NULL DEFAULT 0 CHECK(synced IN (0,1)), PRIMARY KEY(sale_id, item_id)
) WITHOUT ROWID;
CREATE INDEX stock_consumption_item ON stock_consumption(company_id, item_id, synced, qty); -- covering: the availability sum never touches the table
CREATE TRIGGER stock_consumption_forward BEFORE UPDATE ON stock_consumption
  WHEN NEW.sale_id<>OLD.sale_id OR NEW.item_id<>OLD.item_id OR NEW.qty<>OLD.qty OR NEW.company_id<>OLD.company_id OR NEW.synced<OLD.synced
  BEGIN SELECT RAISE(ABORT, 'CONSUMPTION_IMMUTABLE'); END;
CREATE TRIGGER stock_consumption_no_delete BEFORE DELETE ON stock_consumption BEGIN SELECT RAISE(ABORT, 'CONSUMPTION_IMMUTABLE'); END;

-- Persistent identity of a charge attempt, written BEFORE the cashier takes money, so a crash leaves a trace.
-- request_hash binds the attempt to what was confirmed (cart, snapshot, tendered amount): same id, other content = conflict.
CREATE TABLE charge_attempt(
  attempt_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL, cart_id TEXT NOT NULL, prepared_hash TEXT NOT NULL, operator_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('STARTED','CONFIRMED','ABANDONED')), request_hash TEXT, sale_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX charge_attempt_open ON charge_attempt(company_id, terminal_id, state);
CREATE TRIGGER charge_attempt_final BEFORE UPDATE ON charge_attempt WHEN OLD.state<>'STARTED' BEGIN SELECT RAISE(ABORT, 'ATTEMPT_FINAL'); END;

-- Auditable incidents: cash surplus/shortage at close, interrupted or abandoned charges. Append-only.
CREATE TABLE till_incident(
  incident_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, session_id TEXT, kind TEXT NOT NULL, ref_id TEXT, created_at INTEGER NOT NULL, created_by TEXT NOT NULL,
  body BLOB NOT NULL, body_mac TEXT NOT NULL
);
CREATE TRIGGER till_incident_no_update BEFORE UPDATE ON till_incident BEGIN SELECT RAISE(ABORT, 'INCIDENT_IMMUTABLE'); END;
CREATE TRIGGER till_incident_no_delete BEFORE DELETE ON till_incident BEGIN SELECT RAISE(ABORT, 'INCIDENT_IMMUTABLE'); END;
