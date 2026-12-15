-- R08 offline: the effective mandatory-printing policy of ONE terminal, versioned. `source` says who owns it: CENTRAL
-- (distributed by the instance, monotonic version, the terminal cannot lower it) or EDGE_LOCAL (administered by a
-- permanent Edge). The row only ever adds an obligation: losing contact with central never removes it.
CREATE TABLE print_policy_local(
  company_id TEXT NOT NULL, terminal_id TEXT NOT NULL, version INTEGER NOT NULL,
  mandatory_sale INTEGER NOT NULL DEFAULT 0, mandatory_cancellation INTEGER NOT NULL DEFAULT 0, mandatory_refund INTEGER NOT NULL DEFAULT 0,
  copies INTEGER NOT NULL DEFAULT 1 CHECK(copies BETWEEN 1 AND 5),
  primary_printer TEXT, fallback_printer TEXT,
  source TEXT NOT NULL CHECK(source IN ('CENTRAL','EDGE_LOCAL')),
  updated_at INTEGER NOT NULL, updated_by TEXT,
  PRIMARY KEY(company_id, terminal_id)
);

-- Authorised copies of one document travel in ONE job (one AUTO job per document stays the idempotency guard): the transport
-- sends the rendered document `copies` times and the recorded hash/size cover every copy.
ALTER TABLE print_job ADD COLUMN copies INTEGER NOT NULL DEFAULT 1 CHECK(copies BETWEEN 1 AND 5);

-- R08: an authorised exception keeps the original obligation (the AUTO job and its document) and records who excused it and why.
-- The job is closed as CANCELLED/EXCEPTION_AUTHORIZED; nothing pretends the paper came out and the sale/refund is untouched.
CREATE TABLE print_exception_local(
  job_id TEXT PRIMARY KEY REFERENCES print_job(job_id), company_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  doc_kind TEXT NOT NULL, doc_id TEXT, reason TEXT NOT NULL CHECK(length(reason) >= 5), approved_by TEXT NOT NULL, created_at INTEGER NOT NULL
);

-- R08: result of EACH authorised copy of a logical job. A retry of a partly sent job sends only the copies not SUBMITTED yet;
-- an UNKNOWN copy keeps the job UNKNOWN until a person decides (never resent automatically).
CREATE TABLE print_job_copy(
  job_id TEXT NOT NULL REFERENCES print_job(job_id), copy_no INTEGER NOT NULL CHECK(copy_no BETWEEN 1 AND 5),
  state TEXT NOT NULL CHECK(state IN ('SUBMITTED','FAILED','UNKNOWN')), spool_job INTEGER, error TEXT, updated_at INTEGER NOT NULL,
  PRIMARY KEY(job_id, copy_no)
);
