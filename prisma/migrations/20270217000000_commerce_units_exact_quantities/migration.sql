-- F05-C0: commercial units and exact fractional quantities. Additive and value-preserving:
-- every existing integer quantity becomes the same quantity with three decimals (5 -> 5.000 pieces).
BEGIN;

ALTER TABLE catalog_product
  ADD COLUMN quantity_unit text NOT NULL DEFAULT 'PIECE',
  ADD COLUMN quantity_min numeric(12,3) NOT NULL DEFAULT 1,
  ADD COLUMN quantity_step numeric(12,3) NOT NULL DEFAULT 1,
  ADD CONSTRAINT catalog_product_quantity_unit_chk CHECK (quantity_unit IN ('PIECE','KG','L','M')),
  ADD CONSTRAINT catalog_product_quantity_rule_chk CHECK (quantity_min > 0 AND quantity_step > 0 AND quantity_min >= quantity_step
    AND (quantity_unit <> 'PIECE' OR (quantity_min = trunc(quantity_min) AND quantity_step = trunc(quantity_step))));

-- Historical meaning of a sale line never follows the product's current configuration.
ALTER TABLE pos_order_line ADD COLUMN quantity_unit text NOT NULL DEFAULT 'PIECE',
  ADD CONSTRAINT pos_order_line_quantity_unit_chk CHECK (quantity_unit IN ('PIECE','KG','L','M'));

-- PostgreSQL refuses to retype a column named in a trigger's UPDATE OF list: drop and recreate the same triggers.
DROP TRIGGER commerce_product_stock_guard ON catalog_product;
DROP TRIGGER commerce_variant_stock_guard ON catalog_product_variant;
DROP TRIGGER commerce_balance_projection ON catalog_stock_balance;
ALTER TABLE catalog_product ALTER COLUMN stock TYPE numeric(14,3) USING stock::numeric(14,3);
ALTER TABLE catalog_product_variant ALTER COLUMN stock TYPE numeric(14,3) USING stock::numeric(14,3);
ALTER TABLE catalog_stock_balance ALTER COLUMN quantity TYPE numeric(14,3) USING quantity::numeric(14,3);
ALTER TABLE catalog_stock_movement ALTER COLUMN quantity_delta TYPE numeric(14,3) USING quantity_delta::numeric(14,3);

CREATE TRIGGER commerce_product_stock_guard BEFORE UPDATE OF stock ON catalog_product FOR EACH ROW EXECUTE FUNCTION commerce_aggregate_stock_guard();
CREATE TRIGGER commerce_variant_stock_guard BEFORE UPDATE OF stock ON catalog_product_variant FOR EACH ROW EXECUTE FUNCTION commerce_aggregate_stock_guard();
CREATE TRIGGER commerce_balance_projection AFTER UPDATE OF quantity ON catalog_stock_balance FOR EACH ROW EXECUTE FUNCTION commerce_balance_projection();

-- A product sold by piece can never hold a fraction, whatever the writer.
CREATE FUNCTION commerce_piece_whole_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v numeric; unit text;
BEGIN
  IF TG_TABLE_NAME = 'catalog_stock_movement' THEN v := NEW.quantity_delta; ELSE v := NEW.quantity; END IF;
  IF v = trunc(v) THEN RETURN NEW; END IF;
  SELECT quantity_unit INTO unit FROM catalog_product WHERE id = NEW.product_id;
  IF unit = 'PIECE' THEN RAISE EXCEPTION 'commerce_piece_requires_whole_quantity' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commerce_balance_whole BEFORE INSERT OR UPDATE OF quantity ON catalog_stock_balance FOR EACH ROW EXECUTE FUNCTION commerce_piece_whole_guard();
CREATE TRIGGER commerce_movement_whole BEFORE INSERT ON catalog_stock_movement FOR EACH ROW EXECUTE FUNCTION commerce_piece_whole_guard();

-- The unit is fixed once the product has any history: changing it would reinterpret past quantities.
CREATE FUNCTION commerce_unit_lock_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.quantity_unit IS DISTINCT FROM OLD.quantity_unit AND (
    EXISTS(SELECT 1 FROM catalog_stock_movement WHERE product_id = OLD.id AND source_type IS DISTINCT FROM 'OPENING_BALANCE')
    OR EXISTS(SELECT 1 FROM pos_order_line WHERE product_id = OLD.id)
    OR EXISTS(SELECT 1 FROM pos_terminal_stock_quota WHERE product_id = OLD.id)
    OR EXISTS(SELECT 1 FROM edge_stock_delegation WHERE product_id = OLD.id)
    OR EXISTS(SELECT 1 FROM catalog_stock_balance WHERE product_id = OLD.id AND quantity <> 0)) THEN
    RAISE EXCEPTION 'commerce_unit_locked' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commerce_product_unit_lock BEFORE UPDATE OF quantity_unit ON catalog_product FOR EACH ROW EXECUTE FUNCTION commerce_unit_lock_guard();

-- Terminal quotas and Edge delegations still count whole units: fractional products stay blocked there until F05-C0 CP2/CP3.
CREATE FUNCTION commerce_whole_units_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM catalog_product WHERE id = NEW.product_id AND quantity_unit <> 'PIECE') THEN
    RAISE EXCEPTION 'commerce_fractional_unit_not_supported_here' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commerce_quota_whole_units BEFORE INSERT ON pos_terminal_stock_quota FOR EACH ROW EXECUTE FUNCTION commerce_whole_units_only_guard();
CREATE TRIGGER commerce_delegation_whole_units BEFORE INSERT ON edge_stock_delegation FOR EACH ROW EXECUTE FUNCTION commerce_whole_units_only_guard();

COMMIT;
