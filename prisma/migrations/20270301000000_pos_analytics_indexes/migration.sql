-- F05-A Commerce Analytics: date-window reads over confirmed sales and refunds. Additive indexes only.
CREATE INDEX "pos_order_company_id_paid_at_idx" ON "pos_order"("company_id", "paid_at");
CREATE INDEX "pos_refund_company_id_created_at_idx" ON "pos_refund"("company_id", "created_at");
