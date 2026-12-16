-- F05-A: cost history is append-only; a sale line is stamped once with the cost effective at the sale's commercial date
-- (paid_at: the original date of an offline sale, not its sync time). Unknown stays NULL (never zero). Stamped costs are immutable.
CREATE FUNCTION catalog_product_cost_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'COST_HISTORY_APPEND_ONLY'; END $$;
CREATE TRIGGER catalog_product_cost_no_update BEFORE UPDATE OR DELETE ON catalog_product_cost FOR EACH ROW
  WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION catalog_product_cost_guard();

-- Only a KNOWN cost is stamped (and then frozen). A line sold before any cost existed stays unstamped, so entering a dated cost
-- later and re-running this function (backfill) stamps it with the cost effective at ITS sale date, never with the current one.
CREATE FUNCTION pos_stamp_line_cost(p_order uuid) RETURNS void LANGUAGE sql AS $$
  WITH k AS (
    SELECT l.id, (SELECT c.unit_cost FROM catalog_product_cost c
                  WHERE c.company_id = o.company_id AND c.product_id = l.product_id
                    AND (c.variant_id IS NULL OR c.variant_id IS NOT DISTINCT FROM l.variant_id)
                    AND (c.outlet_id IS NULL OR c.outlet_id = o.outlet_id)
                    AND (o.currency IS NULL OR c.currency = o.currency)
                    AND c.effective_from <= o.paid_at
                  ORDER BY (c.variant_id IS NOT NULL) DESC, (c.outlet_id IS NOT NULL) DESC, c.effective_from DESC, c.created_at DESC LIMIT 1) AS uc
    FROM pos_order_line l JOIN pos_order o ON o.id = l.order_id
    WHERE o.id = p_order AND o.paid_at IS NOT NULL AND o.status IN ('PAID','REFUNDED')
      AND l.cost_stamped_at IS NULL AND NOT l.voided AND l.product_id IS NOT NULL)
  UPDATE pos_order_line l SET unit_cost = k.uc, cost_stamped_at = now() FROM k WHERE l.id = k.id AND k.uc IS NOT NULL
$$;

CREATE FUNCTION pos_order_cost_trg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pos_stamp_line_cost(NEW.id); RETURN NULL; END $$;
CREATE TRIGGER pos_order_cost_stamp AFTER INSERT OR UPDATE OF status, paid_at ON pos_order FOR EACH ROW
  WHEN (NEW.status IN ('PAID','REFUNDED') AND NEW.paid_at IS NOT NULL) EXECUTE FUNCTION pos_order_cost_trg();

CREATE FUNCTION pos_line_cost_trg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pos_stamp_line_cost(NEW.order_id); RETURN NULL; END $$;
CREATE TRIGGER pos_line_cost_stamp AFTER INSERT ON pos_order_line FOR EACH ROW EXECUTE FUNCTION pos_line_cost_trg();

CREATE FUNCTION pos_line_cost_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.cost_stamped_at IS NOT NULL AND (NEW.unit_cost IS DISTINCT FROM OLD.unit_cost OR NEW.cost_stamped_at IS DISTINCT FROM OLD.cost_stamped_at) THEN
    RAISE EXCEPTION 'LINE_COST_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_line_cost_immutable BEFORE UPDATE ON pos_order_line FOR EACH ROW EXECUTE FUNCTION pos_line_cost_immutable();
