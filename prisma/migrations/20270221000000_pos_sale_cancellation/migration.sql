-- Entrega 1 / R06: commercial cancellation of a CONFIRMED sale. An independent record that keeps the original sale, its
-- payments and movements untouched; money and stock are compensated by a full refund linked here. Additive only.
CREATE TABLE "pos_sale_cancellation" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "refund_id" UUID NOT NULL,
  "receipt_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "folio_text" TEXT,
  "reason" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'ONLINE',
  "created_by_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_sale_cancellation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_sale_cancellation_order_fkey" FOREIGN KEY ("order_id") REFERENCES "pos_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_cancellation_refund_fkey" FOREIGN KEY ("refund_id") REFERENCES "pos_refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_sale_cancellation_source_chk" CHECK ("source" IN ('ONLINE','EDGE','DEVICE'))
);
-- One cancellation per sale, whatever the concurrency or retries.
CREATE UNIQUE INDEX "pos_sale_cancellation_order_key" ON "pos_sale_cancellation"("order_id");
CREATE UNIQUE INDEX "pos_sale_cancellation_refund_key" ON "pos_sale_cancellation"("refund_id");
CREATE INDEX "pos_sale_cancellation_company_idx" ON "pos_sale_cancellation"("company_id","created_at");

-- The cancellation receipt shows the folio of the sale it cancels, so it may repeat a folio (like a reprint).
DROP INDEX "pos_receipt_folio_text_key";
CREATE UNIQUE INDEX "pos_receipt_folio_text_key" ON "pos_receipt"("company_id","folio_text") WHERE "folio_text" IS NOT NULL AND "kind" NOT IN ('REPRINT','CANCELLATION');
