-- F03-D checkpoint 2: supervised contingency under an Edge. A lease granted for contingency is used ONLY while the
-- register operates autonomously (and never in Edge mode), so its folios are exclusive to the contingency.
ALTER TABLE folio_lease ADD COLUMN purpose TEXT NOT NULL DEFAULT 'NORMAL' CHECK (purpose IN ('NORMAL','CONTINGENCY'));
-- Sales confirmed locally during a contingency: their money was taken, so an Edge refusal never voids them (it is
-- reconciled at the Edge instead), and they belong to the parent session the Edge already knows.
CREATE TABLE contingency_sale (
  sale_id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  contingency_id TEXT NOT NULL,
  parent_session_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
