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
