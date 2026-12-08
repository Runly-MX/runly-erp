-- Edge owns the sale and the financial refund. This table holds only a sealed request and its recoverable outcome.
-- No FK to sale: a different terminal may have made the original sale.
CREATE TABLE edge_refund_intent(
 attempt_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
 session_id TEXT NOT NULL REFERENCES till_session(session_id), sale_id TEXT NOT NULL,
 refund_id TEXT NOT NULL UNIQUE, op_id TEXT NOT NULL UNIQUE REFERENCES journal(op_id),
 request_hash TEXT NOT NULL, receipt BLOB NOT NULL, receipt_mac TEXT NOT NULL, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX edge_refund_terminal ON edge_refund_intent(company_id,terminal_id,created_at);
CREATE TRIGGER edge_refund_intent_fixed BEFORE UPDATE ON edge_refund_intent BEGIN SELECT RAISE(ABORT,'INTENT_IMMUTABLE'); END;
CREATE TRIGGER edge_refund_intent_kept BEFORE DELETE ON edge_refund_intent BEGIN SELECT RAISE(ABORT,'INTENT_IMMUTABLE'); END;
CREATE TABLE edge_refund_result(
 refund_id TEXT PRIMARY KEY REFERENCES edge_refund_intent(refund_id),
 state TEXT NOT NULL CHECK(state IN ('CONFIRMED_EDGE','REJECTED_EDGE')),
 created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TRIGGER edge_refund_result_fixed BEFORE UPDATE ON edge_refund_result BEGIN SELECT RAISE(ABORT,'RESULT_IMMUTABLE'); END;
CREATE TRIGGER edge_refund_result_kept BEFORE DELETE ON edge_refund_result BEGIN SELECT RAISE(ABORT,'RESULT_IMMUTABLE'); END;
CREATE TABLE edge_refund_handover(
 refund_id TEXT PRIMARY KEY REFERENCES edge_refund_result(refund_id),
 outcome TEXT NOT NULL CHECK(outcome IN ('DELIVERED','NOT_DELIVERED')), by_user TEXT NOT NULL, approver_id TEXT, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TRIGGER edge_refund_handover_fixed BEFORE UPDATE ON edge_refund_handover BEGIN SELECT RAISE(ABORT,'HANDOVER_IMMUTABLE'); END;
CREATE TRIGGER edge_refund_handover_kept BEFORE DELETE ON edge_refund_handover BEGIN SELECT RAISE(ABORT,'HANDOVER_IMMUTABLE'); END;
