-- F02-E2: cash refunds made by an offline terminal, imported through the commerce inbox. Additive only.

-- Who may refund an imported offline sale. DEVICE: only the terminal that sold it (exclusive authority, never released
-- by expiry). CENTRAL: the device released it (journaled release) or an administrator transferred it after revocation.
ALTER TABLE "pos_order" ADD COLUMN "refund_authority" TEXT, ADD COLUMN "refund_authority_at" TIMESTAMP(3), ADD COLUMN "refund_authority_ref" TEXT;
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_refund_authority_chk" CHECK ("refund_authority" IS NULL OR "refund_authority" IN ('DEVICE','CENTRAL'));

-- The device's own line id, so a refund line can name the sale line it returns.
ALTER TABLE "pos_order_line" ADD COLUMN "source_line_id" TEXT;
CREATE UNIQUE INDEX "pos_order_line_source_line_key" ON "pos_order_line"("order_id","source_line_id") WHERE "source_line_id" IS NOT NULL;

ALTER TABLE "pos_refund" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'ONLINE', ADD COLUMN "device_id" UUID, ADD COLUMN "op_id" UUID, ADD COLUMN "imported_at" TIMESTAMP(3),
  ADD COLUMN "folio_text" TEXT, ADD COLUMN "reason_code" TEXT, ADD COLUMN "authorized_by_id" UUID;
ALTER TABLE "pos_refund" ADD CONSTRAINT "pos_refund_source_chk" CHECK ("source" IN ('ONLINE','OFFLINE_DEVICE'));
ALTER TABLE "pos_refund" ADD CONSTRAINT "pos_refund_offline_device_chk"
  CHECK ("source" = 'ONLINE' OR ("device_id" IS NOT NULL AND "op_id" IS NOT NULL AND "imported_at" IS NOT NULL AND "folio_text" IS NOT NULL AND "authorized_by_id" IS NOT NULL));
CREATE UNIQUE INDEX "pos_refund_company_op_key" ON "pos_refund"("company_id","op_id") WHERE "op_id" IS NOT NULL;
CREATE UNIQUE INDEX "pos_refund_company_folio_key" ON "pos_refund"("company_id","folio_text") WHERE "folio_text" IS NOT NULL;

-- What happened to the returned goods. NULL for online refunds (they keep the restock flag).
ALTER TABLE "pos_refund_line" ADD COLUMN "disposition" TEXT;
ALTER TABLE "pos_refund_line" ADD CONSTRAINT "pos_refund_line_disposition_chk"
  CHECK ("disposition" IS NULL OR "disposition" IN ('RESALABLE','DAMAGED','DEFECTIVE','INSPECTION','NOT_RECEIVED','WRITE_OFF'));

-- Cumulative limit as a persistent constraint, for every refund path (online and imported).
ALTER TABLE "pos_order_line" ADD CONSTRAINT "pos_order_line_returned_le_quantity_chk" CHECK ("returned_quantity" >= 0 AND "returned_quantity" <= "quantity") NOT VALID;
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_refunded_le_paid_chk" CHECK ("refunded_amount" >= 0 AND "refunded_amount" <= "paid_amount") NOT VALID;

ALTER TABLE "pos_commerce_inbox" DROP CONSTRAINT "pos_commerce_inbox_type_chk";
ALTER TABLE "pos_commerce_inbox" ADD CONSTRAINT "pos_commerce_inbox_type_chk"
  CHECK ("op_type" IN ('SALE','CASH_SESSION_OPEN','CASH_MOVEMENT','CASH_SESSION_CLOSE','REFUND','REFUND_RELEASE'));
