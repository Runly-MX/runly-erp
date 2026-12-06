-- F01-E: real catalog projection (company/outlet scoped sellable units) and the proof that it is complete.
ALTER TABLE catalog_item ADD COLUMN product_id TEXT;
ALTER TABLE catalog_item ADD COLUMN variant_id TEXT;
ALTER TABLE catalog_item ADD COLUMN variant_label TEXT;
ALTER TABLE catalog_item ADD COLUMN category_id TEXT;
ALTER TABLE catalog_item ADD COLUMN category_name TEXT;
ALTER TABLE catalog_item ADD COLUMN price TEXT;
ALTER TABLE catalog_item ADD COLUMN currency TEXT;
ALTER TABLE catalog_item ADD COLUMN tax_rate TEXT;
ALTER TABLE catalog_item ADD COLUMN tax_included INTEGER;
ALTER TABLE catalog_item ADD COLUMN price_version INTEGER;
CREATE INDEX catalog_by_product ON catalog_item(company_id, product_id);

-- Every product id the server has shown us (even those that yield no sellable row): the manifest check and
-- hard-deletion detection compare against this set. gen identifies the pass that last confirmed the product.
CREATE TABLE catalog_product_seen(company_id TEXT NOT NULL, product_id TEXT NOT NULL, gen INTEGER NOT NULL, PRIMARY KEY(company_id, product_id)) WITHOUT ROWID;

-- DOWNLOADING and INCOMPLETE block commercial reads; COMPLETE means the last pass matched the server manifest.
CREATE TABLE projection_state(
  company_id TEXT NOT NULL, resource TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('DOWNLOADING','COMPLETE','INCOMPLETE')), gen INTEGER NOT NULL,
  projection_version INTEGER, outlet_id TEXT, currency TEXT, manifest_count INTEGER, manifest_digest TEXT,
  completed_at INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY(company_id, resource)
) WITHOUT ROWID;
