-- Stock held for active layaways (derived release: the hold only counts while its layaway is ACTIVE and not past due).
CREATE TABLE "pos_layaway_reservation" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "outlet_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "variant_id" UUID,
  "quantity" DECIMAL(14,3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_layaway_reservation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_layaway_reservation_qty_positive" CHECK ("quantity" > 0)
);
CREATE INDEX "pos_layaway_reservation_company_id_outlet_id_product_id_idx" ON "pos_layaway_reservation"("company_id", "outlet_id", "product_id");
CREATE INDEX "pos_layaway_reservation_order_id_idx" ON "pos_layaway_reservation"("order_id");
