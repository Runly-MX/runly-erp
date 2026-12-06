-- F02-A: commercial foundation (ADR-05). Folio series and leased ranges come from the instance; what a device
-- actually issued is append-only. Nothing here is a sale: the lab operation that uses it is labelled as such.
CREATE TABLE folio_series(
  company_id TEXT NOT NULL, series_id TEXT NOT NULL, code TEXT NOT NULL, outlet_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  generation INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('ACTIVE','REVOKED','RETIRED')), installed_at INTEGER NOT NULL,
  PRIMARY KEY(company_id, series_id)
) WITHOUT ROWID;
CREATE UNIQUE INDEX folio_series_code ON folio_series(company_id, code);

CREATE TABLE folio_lease(
  company_id TEXT NOT NULL, lease_id TEXT NOT NULL, series_id TEXT NOT NULL, epoch INTEGER NOT NULL CHECK(epoch >= 0),
  range_from INTEGER NOT NULL CHECK(range_from >= 1), range_to INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('ACTIVE','EXHAUSTED','REVOKED')),
  installed_at INTEGER NOT NULL, CHECK(range_to >= range_from), PRIMARY KEY(company_id, lease_id)
) WITHOUT ROWID;

-- A number can be issued once per series, ever; an op id yields exactly one folio. Never updated or deleted.
CREATE TABLE folio_issued(
  series_id TEXT NOT NULL, number INTEGER NOT NULL CHECK(number >= 1), op_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('SALE','REFUND','CASH_MOVEMENT','LAB')),
  restore_epoch INTEGER NOT NULL, issued_at INTEGER NOT NULL, PRIMARY KEY(series_id, number)
) WITHOUT ROWID;
CREATE TRIGGER folio_issued_no_update BEFORE UPDATE ON folio_issued BEGIN SELECT RAISE(ABORT, 'FOLIO_IMMUTABLE'); END;
CREATE TRIGGER folio_issued_no_delete BEFORE DELETE ON folio_issued BEGIN SELECT RAISE(ABORT, 'FOLIO_IMMUTABLE'); END;

-- Permanent identity of every commercial document this terminal created (never expires, unlike sync retries).
CREATE TABLE commercial_identity(
  company_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, op_id TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL, folio_text TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY(company_id, kind, id)
) WITHOUT ROWID;
CREATE TRIGGER commercial_identity_no_update BEFORE UPDATE ON commercial_identity BEGIN SELECT RAISE(ABORT, 'IDENTITY_IMMUTABLE'); END;
CREATE TRIGGER commercial_identity_no_delete BEFORE DELETE ON commercial_identity BEGIN SELECT RAISE(ABORT, 'IDENTITY_IMMUTABLE'); END;
