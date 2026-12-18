-- AirFlow closure D1/D2: credit, points and transfer tenders the central authorized online (a hold or a transfer request
-- a person confirmed) are recorded on the attempt like cards. SQLite cannot widen a CHECK, so the table is rebuilt with
-- every row kept; its two guard triggers are dropped and recreated unchanged.
DROP TRIGGER charge_tender_final;
DROP TRIGGER charge_tender_no_delete;
CREATE TABLE charge_tender_v24(
  tender_id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL REFERENCES charge_attempt(attempt_id), company_id TEXT NOT NULL,
  method TEXT NOT NULL CHECK(method IN ('CARD','CREDIT','POINTS','TRANSFER')), state TEXT NOT NULL CHECK(state IN ('RECORDED','VOIDED')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, body BLOB NOT NULL, body_mac TEXT NOT NULL
) WITHOUT ROWID;
INSERT INTO charge_tender_v24 SELECT tender_id,attempt_id,company_id,method,state,created_at,updated_at,body,body_mac FROM charge_tender;
DROP TABLE charge_tender;
ALTER TABLE charge_tender_v24 RENAME TO charge_tender;
CREATE INDEX charge_tender_attempt ON charge_tender(attempt_id, state);
CREATE TRIGGER charge_tender_final BEFORE UPDATE ON charge_tender WHEN OLD.state<>'RECORDED' OR NEW.state<>'VOIDED' OR NEW.body IS NOT OLD.body BEGIN SELECT RAISE(ABORT, 'TENDER_FINAL'); END;
CREATE TRIGGER charge_tender_no_delete BEFORE DELETE ON charge_tender BEGIN SELECT RAISE(ABORT, 'TENDER_IMMUTABLE'); END;
-- The sale's payments widen the same way (rows kept; immutability triggers recreated unchanged).
DROP TRIGGER sale_payment_no_update;
DROP TRIGGER sale_payment_no_delete;
CREATE TABLE sale_payment_v24(
  payment_id TEXT PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sale(sale_id), company_id TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN ('CASH','CARD','TRANSFER','CREDIT','POINTS')),
  body BLOB NOT NULL, body_mac TEXT NOT NULL
);
INSERT INTO sale_payment_v24 SELECT payment_id,sale_id,company_id,method,body,body_mac FROM sale_payment;
DROP TABLE sale_payment;
ALTER TABLE sale_payment_v24 RENAME TO sale_payment;
CREATE INDEX sale_payment_sale ON sale_payment(sale_id);
CREATE TRIGGER sale_payment_no_update BEFORE UPDATE ON sale_payment BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END;
CREATE TRIGGER sale_payment_no_delete BEFORE DELETE ON sale_payment BEGIN SELECT RAISE(ABORT, 'PAYMENT_IMMUTABLE'); END;
