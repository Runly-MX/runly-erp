-- F05-C: the company's versioned price rule set, installed from the instance (monotonic version, never lowered by the register).
CREATE TABLE price_rule_set(
  company_id TEXT PRIMARY KEY, version INTEGER NOT NULL, rules TEXT NOT NULL, installed_at INTEGER NOT NULL
);
