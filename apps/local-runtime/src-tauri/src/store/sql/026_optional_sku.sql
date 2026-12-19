-- rc.4 (acceptance A-1): a product without SKU is legal in the catalog contract (a cafe menu has several). The
-- projection stored the missing SKU as '' and UNIQUE(company_id, sku) refused the second one, so the register could
-- not download such a catalog. SKU becomes nullable (no invented code), real SKUs stay unique, and the item id
-- (product/variant identity from the instance) remains the only key used for sync. Rebuild = SQLite procedure.
CREATE TABLE catalog_item_v26(
  company_id TEXT NOT NULL, id TEXT NOT NULL, sku TEXT CHECK(sku IS NULL OR sku <> ''), barcode TEXT, name TEXT NOT NULL, name_norm TEXT NOT NULL,
  price_minor INTEGER NOT NULL CHECK(price_minor >= 0), active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), rev INTEGER NOT NULL,
  product_id TEXT, variant_id TEXT, variant_label TEXT, category_id TEXT, category_name TEXT, price TEXT, currency TEXT, tax_rate TEXT,
  tax_included INTEGER, price_version INTEGER, track_stock INTEGER, quantity_unit TEXT, quantity_min TEXT, quantity_step TEXT, image_ref TEXT,
  PRIMARY KEY(company_id, id)
) WITHOUT ROWID;
INSERT INTO catalog_item_v26(company_id,id,sku,barcode,name,name_norm,price_minor,active,rev,product_id,variant_id,variant_label,category_id,category_name,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step,image_ref)
  SELECT company_id,id,NULLIF(sku,''),barcode,name,name_norm,price_minor,active,rev,product_id,variant_id,variant_label,category_id,category_name,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step,image_ref FROM catalog_item;
DROP TABLE catalog_item;
ALTER TABLE catalog_item_v26 RENAME TO catalog_item;
CREATE UNIQUE INDEX catalog_sku ON catalog_item(company_id, sku) WHERE sku IS NOT NULL;
CREATE INDEX catalog_barcode ON catalog_item(company_id, barcode);
CREATE INDEX catalog_name ON catalog_item(company_id, name_norm, id);
CREATE INDEX catalog_by_product ON catalog_item(company_id, product_id);

CREATE TABLE catalog_stage_item_v26(
  company_id TEXT NOT NULL, id TEXT NOT NULL, sku TEXT CHECK(sku IS NULL OR sku <> ''), barcode TEXT, name TEXT NOT NULL, name_norm TEXT NOT NULL,
  price_minor INTEGER NOT NULL CHECK(price_minor >= 0), active INTEGER NOT NULL CHECK(active IN (0,1)), product_id TEXT NOT NULL, variant_id TEXT, variant_label TEXT,
  category_id TEXT, category_name TEXT, price TEXT, currency TEXT, tax_rate TEXT, tax_included INTEGER, price_version INTEGER,
  track_stock INTEGER, quantity_unit TEXT, quantity_min TEXT, quantity_step TEXT, image_ref TEXT, PRIMARY KEY(company_id, id)
) WITHOUT ROWID;
INSERT INTO catalog_stage_item_v26(company_id,id,sku,barcode,name,name_norm,price_minor,active,product_id,variant_id,variant_label,category_id,category_name,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step,image_ref)
  SELECT company_id,id,NULLIF(sku,''),barcode,name,name_norm,price_minor,active,product_id,variant_id,variant_label,category_id,category_name,price,currency,tax_rate,tax_included,price_version,track_stock,quantity_unit,quantity_min,quantity_step,image_ref FROM catalog_stage_item;
DROP TABLE catalog_stage_item;
ALTER TABLE catalog_stage_item_v26 RENAME TO catalog_stage_item;
