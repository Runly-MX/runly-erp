-- AirFlow closure D2/D3: card reconciliation and transfer verification. A row records what a person checked against the
-- bank or the card terminal; Runly never marks a transfer received or a card settled by itself. CREDIT/POINTS rows are
-- holds a register obtained online before charging: the customer books stay append-only and get the real entry at import.
CREATE TABLE "pos_payment_review" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'PENDING',
  "payment_id" UUID,
  "device_id" UUID,
  "attempt_id" TEXT,
  "contact_id" UUID,
  "amount" DECIMAL(12,2) NOT NULL,
  "points" INTEGER,
  "reference" TEXT,
  "bank_reference" TEXT,
  "note" TEXT,
  "requested_by_id" UUID,
  "decided_by_id" UUID,
  "decided_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_payment_review_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_payment_review_kind" CHECK ("kind" IN ('CARD', 'TRANSFER', 'CREDIT', 'POINTS')),
  CONSTRAINT "pos_payment_review_state" CHECK ("state" IN ('PENDING', 'CONFIRMED', 'REJECTED', 'CONSUMED', 'RECONCILED')),
  CONSTRAINT "pos_payment_review_amount_positive" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "pos_payment_review_attempt_key" ON "pos_payment_review"("company_id", "device_id", "attempt_id", "kind");
CREATE UNIQUE INDEX "pos_payment_review_payment_key" ON "pos_payment_review"("payment_id");
CREATE INDEX "pos_payment_review_hold_idx" ON "pos_payment_review"("company_id", "contact_id", "kind", "state");
CREATE INDEX "pos_payment_review_company_id_kind_state_idx" ON "pos_payment_review"("company_id", "kind", "state");
