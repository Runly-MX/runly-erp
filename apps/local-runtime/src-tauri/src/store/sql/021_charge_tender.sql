-- AirFlow D2: an externally approved card recorded on a charge attempt BEFORE the sale confirms, so a crash between the
-- bank terminal's approval and the confirmation never loses it. Amount and approval code are sealed in body. A tender is
-- RECORDED or VOIDED (by a supervisor, once the bank terminal reversed it); nothing else may change and nothing is deleted.
CREATE TABLE charge_tender(
  tender_id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL REFERENCES charge_attempt(attempt_id), company_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK(method IN ('CARD')), state TEXT NOT NULL CHECK(state IN ('RECORDED','VOIDED')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, body BLOB NOT NULL, body_mac TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX charge_tender_attempt ON charge_tender(attempt_id, state);
CREATE TRIGGER charge_tender_final BEFORE UPDATE ON charge_tender WHEN OLD.state<>'RECORDED' OR NEW.state<>'VOIDED' OR NEW.body IS NOT OLD.body BEGIN SELECT RAISE(ABORT, 'TENDER_FINAL'); END;
CREATE TRIGGER charge_tender_no_delete BEFORE DELETE ON charge_tender BEGIN SELECT RAISE(ABORT, 'TENDER_IMMUTABLE'); END;
