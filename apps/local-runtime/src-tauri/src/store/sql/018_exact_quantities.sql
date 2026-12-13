-- F05-C0 CP2-A: exact quantities. Every unit count stored as an INTEGER is re-expressed in THOUSANDTHS of the item's unit
-- (5 pieces -> 5000): the meaning of each row is preserved, only the unit of the column changes. Sealed bodies, folios,
-- identities, receipts and the signed operations in the journal/outbox are not touched. The migration runs in one
-- transaction after a VACUUM INTO snapshot; a binary without this migration refuses the database (SCHEMA_TOO_NEW),
-- so no old runtime can ever read thousandths as pieces. Cart lines inside sealed bodies keep `qty` (pieces) until
-- they are rewritten; readers derive thousandths from `qtyMilli` or, for older bodies, `qty * 1000`.
DROP TRIGGER stock_consumption_forward;
DROP TRIGGER refund_line_no_update;

UPDATE cart_reserve SET qty = qty * 1000;
UPDATE stock_quota SET assigned = assigned * 1000, consumed_known = consumed_known * 1000;
UPDATE stock_consumption SET qty = qty * 1000;
UPDATE refund_line SET qty = qty * 1000, sold_qty = sold_qty * 1000;

CREATE TRIGGER stock_consumption_forward BEFORE UPDATE ON stock_consumption
  WHEN NEW.sale_id<>OLD.sale_id OR NEW.item_id<>OLD.item_id OR NEW.qty<>OLD.qty OR NEW.company_id<>OLD.company_id OR NEW.synced<OLD.synced
  BEGIN SELECT RAISE(ABORT, 'CONSUMPTION_IMMUTABLE'); END;
CREATE TRIGGER refund_line_no_update BEFORE UPDATE ON refund_line BEGIN SELECT RAISE(ABORT, 'REFUND_IMMUTABLE'); END;

-- Unit rules of each sellable row (decimal strings, thousandths), downloaded only when the device declares the exact-quantity contract.
ALTER TABLE catalog_item ADD COLUMN quantity_unit TEXT;
ALTER TABLE catalog_item ADD COLUMN quantity_min TEXT;
ALTER TABLE catalog_item ADD COLUMN quantity_step TEXT;
ALTER TABLE catalog_stage_item ADD COLUMN quantity_unit TEXT;
ALTER TABLE catalog_stage_item ADD COLUMN quantity_min TEXT;
ALTER TABLE catalog_stage_item ADD COLUMN quantity_step TEXT;

-- The unit rules (kg, L, m) arrive with the catalog rows: a catalog downloaded before this schema carries none, so the next sync
-- re-downloads it in full (the existing, verified, atomic-activation path) instead of waiting for products to change on the instance.
INSERT OR IGNORE INTO runtime_meta(key,value) SELECT 'catalog_force_full:' || company_id, '1' FROM projection_state WHERE resource='catalog';
