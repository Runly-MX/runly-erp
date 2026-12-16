-- F05-C guards: value checks, idempotency and append-only books. Separate file so test harnesses that build the tables from the
-- Prisma schema can apply the same guards.
ALTER TABLE "pos_customer_profile" ADD CONSTRAINT "pos_customer_profile_nonneg" CHECK ("credit_limit" >= 0 AND "credit_days" >= 0);
ALTER TABLE "pos_credit_entry" ADD CONSTRAINT "pos_credit_entry_kind" CHECK ("kind" IN ('CHARGE','PAYMENT','REVERSAL','ADJUST'));
ALTER TABLE "pos_credit_entry" ADD CONSTRAINT "pos_credit_entry_sign" CHECK (("kind" = 'CHARGE' AND "amount" > 0) OR ("kind" IN ('PAYMENT','REVERSAL') AND "amount" < 0) OR "kind" = 'ADJUST');
ALTER TABLE "pos_loyalty_setting" ADD CONSTRAINT "pos_loyalty_setting_nonneg" CHECK ("earn_per_100" >= 0 AND "redeem_value" > 0);
ALTER TABLE "pos_loyalty_entry" ADD CONSTRAINT "pos_loyalty_entry_kind" CHECK ("kind" IN ('EARN','REDEEM','REVERSE_EARN','REVERSE_REDEEM','ADJUST'));
ALTER TABLE "pos_quote" ADD CONSTRAINT "pos_quote_status" CHECK ("status" IN ('DRAFT','SENT','CONVERTED','CANCELLED'));
ALTER TABLE "pos_layaway" ADD CONSTRAINT "pos_layaway_status" CHECK ("status" IN ('ACTIVE','SETTLED','CANCELLED'));
CREATE UNIQUE INDEX "pos_credit_entry_idempotency_key" ON "pos_credit_entry"("company_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;
CREATE UNIQUE INDEX "pos_loyalty_entry_idempotency_key" ON "pos_loyalty_entry"("company_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL;
CREATE FUNCTION pos_book_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'BOOK_ENTRY_IMMUTABLE: % entries are append-only', TG_TABLE_NAME USING ERRCODE = 'P0001'; END $$;
CREATE TRIGGER pos_credit_entry_immutable BEFORE UPDATE OR DELETE ON "pos_credit_entry" FOR EACH ROW EXECUTE FUNCTION pos_book_immutable();
CREATE TRIGGER pos_loyalty_entry_immutable BEFORE UPDATE OR DELETE ON "pos_loyalty_entry" FOR EACH ROW EXECUTE FUNCTION pos_book_immutable();
