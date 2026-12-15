-- F05-C0 CP3-B: Edge delegations hold exact quantities (thousandths) so a hybrid Edge can be granted a measured item (kg, L, m).
-- Value-preserving: 5 units stay 5.000 units; no event, identity, generation or signature is rewritten. The signed release message
-- writes the quantity with trailing zeros removed ("5", "2.5"), which for whole quantities is byte-identical to the integer form.
BEGIN;

ALTER TABLE edge_stock_delegation
  ALTER COLUMN assigned TYPE numeric(14,3), ALTER COLUMN consumed TYPE numeric(14,3), ALTER COLUMN returned TYPE numeric(14,3),
  ALTER COLUMN released TYPE numeric(14,3), ALTER COLUMN release_requested TYPE numeric(14,3);
ALTER TABLE edge_stock_delegation ALTER COLUMN assigned SET DEFAULT 0, ALTER COLUMN consumed SET DEFAULT 0, ALTER COLUMN returned SET DEFAULT 0,
  ALTER COLUMN released SET DEFAULT 0, ALTER COLUMN release_requested SET DEFAULT 0;
ALTER TABLE edge_stock_delegation_event ALTER COLUMN delta TYPE numeric(14,3);
ALTER TABLE edge_applied_stock ALTER COLUMN applied_assigned TYPE numeric(14,3);
ALTER TABLE edge_applied_stock ALTER COLUMN applied_assigned SET DEFAULT 0;
ALTER TABLE edge_stock_release ALTER COLUMN quantity TYPE numeric(14,3);

-- The whole-unit refusal of CP1 becomes the ledger's own rule: a PIECE product never holds a fraction in any component.
DROP TRIGGER commerce_delegation_whole_units ON edge_stock_delegation;
CREATE FUNCTION commerce_delegation_piece_whole_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.assigned = trunc(NEW.assigned) AND NEW.consumed = trunc(NEW.consumed) AND NEW.returned = trunc(NEW.returned)
     AND NEW.released = trunc(NEW.released) AND NEW.release_requested = trunc(NEW.release_requested) THEN RETURN NEW; END IF;
  IF EXISTS(SELECT 1 FROM catalog_product WHERE id = NEW.product_id AND quantity_unit = 'PIECE') THEN
    RAISE EXCEPTION 'commerce_piece_requires_whole_quantity' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commerce_delegation_whole BEFORE INSERT OR UPDATE OF assigned, consumed, returned, released, release_requested ON edge_stock_delegation
  FOR EACH ROW EXECUTE FUNCTION commerce_delegation_piece_whole_guard();

COMMIT;
