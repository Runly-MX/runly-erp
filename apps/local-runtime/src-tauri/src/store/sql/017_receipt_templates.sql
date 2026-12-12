-- F05-B: receipt templates received from the instance or the Edge. Versions are immutable and kept forever, so every
-- document reprints with the exact version it was issued with; the active row says what NEW documents use.
CREATE TABLE receipt_template_version(
  company_id TEXT NOT NULL, sha256 TEXT NOT NULL, template_id TEXT NOT NULL, version INTEGER NOT NULL,
  document_type TEXT NOT NULL CHECK(document_type IN ('SALE','REFUND','CASH_CLOSE')), name TEXT NOT NULL, body TEXT NOT NULL CHECK(length(body) <= 16384),
  installed_at INTEGER NOT NULL, PRIMARY KEY(company_id, sha256)
) WITHOUT ROWID;
CREATE TRIGGER receipt_template_version_no_update BEFORE UPDATE ON receipt_template_version BEGIN SELECT RAISE(ABORT, 'TEMPLATE_VERSION_IMMUTABLE'); END;
CREATE TRIGGER receipt_template_version_no_delete BEFORE DELETE ON receipt_template_version BEGIN SELECT RAISE(ABORT, 'TEMPLATE_VERSION_IMMUTABLE'); END;

CREATE TABLE receipt_template_active(
  company_id TEXT NOT NULL, document_type TEXT NOT NULL CHECK(document_type IN ('SALE','REFUND','CASH_CLOSE')), sha256 TEXT NOT NULL,
  scope TEXT, installed_at INTEGER NOT NULL, PRIMARY KEY(company_id, document_type),
  FOREIGN KEY(company_id, sha256) REFERENCES receipt_template_version(company_id, sha256)
) WITHOUT ROWID;
