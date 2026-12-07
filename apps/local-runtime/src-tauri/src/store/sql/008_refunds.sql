-- F02-E2: cash refunds of this terminal's own sales. The original sale, its payment, folio and receipt are never
-- touched: a refund is a separate, append-only compensating document with its own folio, linked to the sale.
-- Amounts live in the sealed receipt; only routing ids, states and unit counts stay in clear.

-- Persistent identity of a refund attempt, written BEFORE money leaves the drawer (same pattern as charge_attempt).
CREATE TABLE refund_attempt(
  attempt_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL, sale_id TEXT NOT NULL REFERENCES sale(sale_id), operator_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('STARTED','CONFIRMED','ABANDONED')), request_hash TEXT, refund_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX refund_attempt_open ON refund_attempt(company_id, terminal_id, state);
CREATE TRIGGER refund_attempt_final BEFORE UPDATE ON refund_attempt WHEN OLD.state<>'STARTED' BEGIN SELECT RAISE(ABORT, 'ATTEMPT_FINAL'); END;

-- Exclusive refund authority: while a sale has no release row only THIS terminal may refund it (the instance refuses
-- refunds of it from anywhere else). A release is final and is journaled after every refund of the sale.
CREATE TABLE refund_release(
  sale_id TEXT PRIMARY KEY REFERENCES sale(sale_id), company_id TEXT NOT NULL, op_id TEXT NOT NULL UNIQUE, release_id TEXT NOT NULL UNIQUE,
  by_user TEXT NOT NULL, approver_id TEXT NOT NULL, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TRIGGER refund_release_no_update BEFORE UPDATE ON refund_release BEGIN SELECT RAISE(ABORT, 'RELEASE_IMMUTABLE'); END;
CREATE TRIGGER refund_release_no_delete BEFORE DELETE ON refund_release BEGIN SELECT RAISE(ABORT, 'RELEASE_IMMUTABLE'); END;

-- A confirmed refund: one per attempt, per folio, per journal operation.
CREATE TABLE refund(
  refund_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, outlet_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES till_session(session_id), sale_id TEXT NOT NULL REFERENCES sale(sale_id), operator_id TEXT NOT NULL, approver_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL UNIQUE, op_id TEXT NOT NULL UNIQUE, series_id TEXT NOT NULL, folio_number INTEGER NOT NULL, folio_text TEXT NOT NULL,
  created_at INTEGER NOT NULL, receipt BLOB NOT NULL, receipt_hash TEXT NOT NULL, receipt_mac TEXT NOT NULL,
  UNIQUE(series_id, folio_number)
);
CREATE INDEX refund_by_sale ON refund(sale_id, created_at);
CREATE INDEX refund_by_session ON refund(session_id);
CREATE INDEX refund_by_terminal_time ON refund(company_id, terminal_id, created_at, refund_id);
CREATE TRIGGER refund_no_update BEFORE UPDATE ON refund BEGIN SELECT RAISE(ABORT, 'REFUND_IMMUTABLE'); END;
CREATE TRIGGER refund_no_delete BEFORE DELETE ON refund BEGIN SELECT RAISE(ABORT, 'REFUND_IMMUTABLE'); END;
CREATE TRIGGER refund_after_release BEFORE INSERT ON refund WHEN EXISTS(SELECT 1 FROM refund_release WHERE sale_id=NEW.sale_id)
  BEGIN SELECT RAISE(ABORT, 'REFUND_AUTHORITY_RELEASED'); END;

-- Units returned per sale line, and what happens to the goods. The cumulative limit is a persistent constraint (two
-- processes, two requests or a bug in the caller cannot exceed what was sold), not a check in the interface.
CREATE TABLE refund_line(
  refund_id TEXT NOT NULL REFERENCES refund(refund_id), sale_id TEXT NOT NULL, line_id TEXT NOT NULL, item_id TEXT,
  sold_qty INTEGER NOT NULL CHECK(sold_qty > 0), qty INTEGER NOT NULL CHECK(qty > 0),
  disposition TEXT NOT NULL CHECK(disposition IN ('RESALABLE','DAMAGED','DEFECTIVE','INSPECTION','NOT_RECEIVED','WRITE_OFF')),
  PRIMARY KEY(refund_id, line_id)
) WITHOUT ROWID;
CREATE INDEX refund_line_by_sale ON refund_line(sale_id, line_id, qty, sold_qty);
CREATE TRIGGER refund_line_limit BEFORE INSERT ON refund_line
  WHEN NEW.qty + (SELECT COALESCE(SUM(qty), 0) FROM refund_line WHERE sale_id=NEW.sale_id AND line_id=NEW.line_id) > NEW.sold_qty
    OR EXISTS(SELECT 1 FROM refund_line WHERE sale_id=NEW.sale_id AND line_id=NEW.line_id AND sold_qty<>NEW.sold_qty)
  BEGIN SELECT RAISE(ABORT, 'REFUND_EXCEEDS_QUANTITY'); END;
CREATE TRIGGER refund_line_no_update BEFORE UPDATE ON refund_line BEGIN SELECT RAISE(ABORT, 'REFUND_IMMUTABLE'); END;
CREATE TRIGGER refund_line_no_delete BEFORE DELETE ON refund_line BEGIN SELECT RAISE(ABORT, 'REFUND_IMMUTABLE'); END;

-- Handing the cash to the customer cannot be committed together with SQLite. The refund commits first (REFUND_OUT
-- included); a person then records the handover. A refund without this row after a restart is an incident a
-- supervisor resolves; the money is never paid out a second time automatically.
CREATE TABLE refund_handover(
  refund_id TEXT PRIMARY KEY REFERENCES refund(refund_id), company_id TEXT NOT NULL, outcome TEXT NOT NULL CHECK(outcome IN ('DELIVERED','NOT_DELIVERED')),
  by_user TEXT NOT NULL, approver_id TEXT, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TRIGGER refund_handover_no_update BEFORE UPDATE ON refund_handover BEGIN SELECT RAISE(ABORT, 'HANDOVER_IMMUTABLE'); END;
CREATE TRIGGER refund_handover_no_delete BEFORE DELETE ON refund_handover BEGIN SELECT RAISE(ABORT, 'HANDOVER_IMMUTABLE'); END;

-- Refund documents print like sales. Widening the doc_kind CHECK needs SQLite's table rebuild (keys are off here).
CREATE TABLE print_job_v8(
  job_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  doc_kind TEXT NOT NULL CHECK(doc_kind IN ('SALE','CASH_CLOSE','TEST','REFUND')), doc_id TEXT,
  origin TEXT NOT NULL CHECK(origin IN ('AUTO','MANUAL','REPRINT','TEST')), copy INTEGER NOT NULL CHECK(copy IN (0,1)),
  state TEXT NOT NULL CHECK(state IN ('QUEUED','SENDING','SUBMITTED','FAILED','UNKNOWN','CANCELLED','PRINTED_CONFIRMED')),
  printer TEXT, attempts INTEGER NOT NULL DEFAULT 0, spool_job INTEGER, error TEXT, note TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, resolved_by TEXT, note_sealed BLOB, note_mac TEXT
);
INSERT INTO print_job_v8 SELECT job_id,company_id,terminal_id,doc_kind,doc_id,origin,copy,state,printer,attempts,spool_job,error,note,created_by,created_at,updated_at,resolved_by,note_sealed,note_mac FROM print_job;
DROP TABLE print_job;
ALTER TABLE print_job_v8 RENAME TO print_job;
CREATE UNIQUE INDEX print_job_one_auto ON print_job(doc_id) WHERE origin = 'AUTO';
CREATE INDEX print_job_by_doc ON print_job(company_id, doc_id, created_at);
CREATE INDEX print_job_by_state ON print_job(company_id, terminal_id, state, created_at);
CREATE TRIGGER print_job_no_delete BEFORE DELETE ON print_job BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_KEPT'); END;
CREATE TRIGGER print_job_final BEFORE UPDATE ON print_job WHEN OLD.state IN ('CANCELLED','PRINTED_CONFIRMED') BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_FINAL'); END;
CREATE TRIGGER print_job_fixed BEFORE UPDATE ON print_job
  WHEN NEW.job_id<>OLD.job_id OR NEW.doc_kind<>OLD.doc_kind OR NEW.doc_id IS NOT OLD.doc_id OR NEW.origin<>OLD.origin OR NEW.copy<>OLD.copy OR NEW.created_at<>OLD.created_at
  BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_FIXED'); END;
