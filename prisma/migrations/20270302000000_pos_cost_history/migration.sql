-- F05-A: product brand, minimum stock, append-only cost history and the immutable cost stamp on sale lines. Additive only.
ALTER TABLE "catalog_product" ADD COLUMN "brand" TEXT, ADD COLUMN "min_stock" DECIMAL(14,3);
ALTER TABLE "pos_order_line" ADD COLUMN "unit_cost" DECIMAL(14,4), ADD COLUMN "cost_stamped_at" TIMESTAMP(3);

CREATE TABLE "catalog_product_cost" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "variant_id" UUID,
  "outlet_id" UUID,
  "unit_cost" DECIMAL(14,4) NOT NULL,
  "currency" TEXT NOT NULL,
  "effective_from" TIMESTAMP(3) NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'MANUAL',
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_product_cost_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalog_product_cost_nonneg" CHECK ("unit_cost" >= 0),
  CONSTRAINT "catalog_product_cost_product_fkey" FOREIGN KEY ("product_id") REFERENCES "catalog_product"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "catalog_product_cost_company_id_product_id_effective_from_idx" ON "catalog_product_cost"("company_id", "product_id", "effective_from" DESC);
