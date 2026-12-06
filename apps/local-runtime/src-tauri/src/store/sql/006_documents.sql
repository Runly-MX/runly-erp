-- F02-D: receipt profile, brand assets, per-terminal printer and the persistent print queue.
-- Printing is an effect AFTER the commercial commit: a job never changes a sale, a folio, a payment or stock.

-- Last receipt profile downloaded from the instance (company level, versioned; an older reply never replaces a newer one).
CREATE TABLE receipt_profile(
  company_id TEXT PRIMARY KEY, version INTEGER NOT NULL, body TEXT NOT NULL, logo_sha256 TEXT, fetched_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Validated PNG logos by content hash. Append-only, so a document always reprints with the logo it was issued with.
CREATE TABLE brand_asset(
  sha256 TEXT PRIMARY KEY, png BLOB NOT NULL CHECK(length(png) <= 65536), width INTEGER NOT NULL, height INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TRIGGER brand_asset_no_update BEFORE UPDATE ON brand_asset BEGIN SELECT RAISE(ABORT, 'ASSET_IMMUTABLE'); END;
CREATE TRIGGER brand_asset_no_delete BEFORE DELETE ON brand_asset BEGIN SELECT RAISE(ABORT, 'ASSET_IMMUTABLE'); END;

-- Printer of this terminal. AUTO prints the receipt after each sale; ASK offers it; MANUAL only on demand; OFF never.
CREATE TABLE printer_config(
  company_id TEXT NOT NULL, terminal_id TEXT NOT NULL, printer TEXT, paper INTEGER NOT NULL CHECK(paper IN (58, 80)),
  columns INTEGER NOT NULL CHECK(columns BETWEEN 24 AND 64), margin_mm INTEGER NOT NULL CHECK(margin_mm BETWEEN 0 AND 10),
  mode TEXT NOT NULL CHECK(mode IN ('AUTO','ASK','MANUAL','OFF')), version INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  PRIMARY KEY(company_id, terminal_id)
) WITHOUT ROWID;

-- Print jobs. SUBMITTED = the Windows spooler accepted the job (NOT paper confirmed). PRINTED_CONFIRMED only by an
-- operator who saw the paper. SENDING found at startup becomes UNKNOWN and is never retried automatically.
CREATE TABLE print_job(
  job_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  doc_kind TEXT NOT NULL CHECK(doc_kind IN ('SALE','CASH_CLOSE','TEST')), doc_id TEXT,
  origin TEXT NOT NULL CHECK(origin IN ('AUTO','MANUAL','REPRINT','TEST')), copy INTEGER NOT NULL CHECK(copy IN (0,1)),
  state TEXT NOT NULL CHECK(state IN ('QUEUED','SENDING','SUBMITTED','FAILED','UNKNOWN','CANCELLED','PRINTED_CONFIRMED')),
  printer TEXT, attempts INTEGER NOT NULL DEFAULT 0, spool_job INTEGER, error TEXT, note TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, resolved_by TEXT
);
CREATE UNIQUE INDEX print_job_one_auto ON print_job(doc_id) WHERE origin = 'AUTO';
CREATE INDEX print_job_by_doc ON print_job(company_id, doc_id, created_at);
CREATE INDEX print_job_by_state ON print_job(company_id, terminal_id, state, created_at);
CREATE TRIGGER print_job_no_delete BEFORE DELETE ON print_job BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_KEPT'); END;
CREATE TRIGGER print_job_final BEFORE UPDATE ON print_job WHEN OLD.state IN ('CANCELLED','PRINTED_CONFIRMED') BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_FINAL'); END;
CREATE TRIGGER print_job_fixed BEFORE UPDATE ON print_job
  WHEN NEW.job_id<>OLD.job_id OR NEW.doc_kind<>OLD.doc_kind OR NEW.doc_id IS NOT OLD.doc_id OR NEW.origin<>OLD.origin OR NEW.copy<>OLD.copy OR NEW.created_at<>OLD.created_at
  BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_FIXED'); END;

-- Keyset pagination of the local history (newest first) for this terminal.
CREATE INDEX sale_by_terminal_time ON sale(company_id, terminal_id, created_at, sale_id);
