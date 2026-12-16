-- F05-C Commerce Pro: price rules (price lists, tiers, promotions, bundles). The rule body is validated by the shared
-- engine contract (packages/local-identity pricing.js); every change bumps the company rule-set version.
-- Sale lines snapshot the applied rule ids and version.
CREATE TABLE "catalog_price_rule" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "rule" JSONB NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_price_rule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "catalog_price_rule_company_id_active_idx" ON "catalog_price_rule"("company_id", "active");
CREATE TABLE "catalog_price_rule_set" (
  "company_id" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_price_rule_set_pkey" PRIMARY KEY ("company_id")
);
-- Every published version keeps its body, so an offline sale is verified against the exact rules its register held.
CREATE TABLE "catalog_price_rule_set_version" (
  "company_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "catalog_price_rule_set_version_pkey" PRIMARY KEY ("company_id", "version")
);
ALTER TABLE "pos_order_line" ADD COLUMN "pricing" JSONB;
