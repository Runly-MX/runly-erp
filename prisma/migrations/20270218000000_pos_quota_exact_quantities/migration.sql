-- F05-C0 CP2-B: terminal quotas hold exact quantities (thousandths) so a measured item (kg, L, m) can be granted to a terminal.
-- Value-preserving: 5 units stay 5.000 units. Edge delegations stay whole-unit and still refuse measured items (CP3).
BEGIN;

ALTER TABLE pos_terminal_stock_quota ALTER COLUMN assigned TYPE numeric(14,3), ALTER COLUMN consumed TYPE numeric(14,3);
ALTER TABLE pos_terminal_stock_quota ALTER COLUMN assigned SET DEFAULT 0, ALTER COLUMN consumed SET DEFAULT 0;
ALTER TABLE pos_terminal_stock_quota_event ALTER COLUMN delta TYPE numeric(14,3);

-- The whole-unit refusal of CP1 becomes the same rule the stock ledger has: a PIECE product never holds a fraction.
DROP TRIGGER commerce_quota_whole_units ON pos_terminal_stock_quota;
CREATE FUNCTION commerce_quota_piece_whole_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.assigned = trunc(NEW.assigned) AND NEW.consumed = trunc(NEW.consumed) THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM catalog_product WHERE id = NEW.product_id AND quantity_unit = 'PIECE') THEN
    RAISE EXCEPTION 'commerce_piece_requires_whole_quantity' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commerce_quota_whole BEFORE INSERT OR UPDATE OF assigned, consumed ON pos_terminal_stock_quota FOR EACH ROW EXECUTE FUNCTION commerce_quota_piece_whole_guard();

COMMIT;
