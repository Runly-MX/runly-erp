-- F05-C Commerce Pro: customers on top of Contacts, a minimal append-only credit book (receivables), a points book,
-- quotes and layaways. Balances are always SUMs of immutable entries, never editable columns.
ALTER TABLE "pos_order" ADD COLUMN "customer_id" UUID;
CREATE INDEX "pos_order_company_id_customer_id_idx" ON "pos_order"("company_id", "customer_id") WHERE "customer_id" IS NOT NULL;

CREATE TABLE "pos_customer_profile" (
  "company_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "price_group" TEXT,
  "credit_limit" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "credit_days" INTEGER NOT NULL DEFAULT 0,
  "loyalty_enabled" BOOLEAN NOT NULL DEFAULT true,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_customer_profile_pkey" PRIMARY KEY ("company_id", "contact_id"),
  CONSTRAINT "pos_customer_profile_contact_fkey" FOREIGN KEY ("contact_id") REFERENCES "contact"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "pos_credit_entry" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "order_id" UUID,
  "refund_id" UUID,
  "session_id" UUID,
  "due_date" TIMESTAMP(3),
  "method_id" UUID,
  "reference" TEXT,
  "note" TEXT,
  "idempotency_key" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_credit_entry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "pos_credit_entry_company_id_contact_id_created_at_idx" ON "pos_credit_entry"("company_id", "contact_id", "created_at");

CREATE TABLE "pos_loyalty_setting" (
  "company_id" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "earn_per_100" DECIMAL(8,2) NOT NULL DEFAULT 5,
  "redeem_value" DECIMAL(8,4) NOT NULL DEFAULT 0.10,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_loyalty_setting_pkey" PRIMARY KEY ("company_id")
);

CREATE TABLE "pos_loyalty_entry" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "points" INTEGER NOT NULL,
  "order_id" UUID,
  "refund_id" UUID,
  "note" TEXT,
  "idempotency_key" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_loyalty_entry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "pos_loyalty_entry_company_id_contact_id_created_at_idx" ON "pos_loyalty_entry"("company_id", "contact_id", "created_at");

CREATE TABLE "pos_quote" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "outlet_id" UUID NOT NULL,
  "contact_id" UUID,
  "number" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "valid_until" TIMESTAMP(3) NOT NULL,
  "currency" TEXT NOT NULL,
  "lines" JSONB NOT NULL,
  "total_amount" DECIMAL(12,2) NOT NULL,
  "note" TEXT,
  "converted_order_id" UUID,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_quote_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_quote_company_id_number_key" ON "pos_quote"("company_id", "number");
CREATE INDEX "pos_quote_company_id_status_idx" ON "pos_quote"("company_id", "status");

-- A layaway is an ordinary open order (its advances are ordinary payments); this row only adds the customer terms.
CREATE TABLE "pos_layaway" (
  "order_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "due_date" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "note" TEXT,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_layaway_pkey" PRIMARY KEY ("order_id")
);
CREATE INDEX "pos_layaway_company_id_status_idx" ON "pos_layaway"("company_id", "status");
