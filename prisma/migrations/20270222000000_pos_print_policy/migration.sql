-- Entrega 1 / R08: mandatory printing policy (company / outlet / terminal) and audited exceptions. Additive only.
-- The obligation is DERIVED from the receipt (created in the same transaction as the sale), never from a print job, so no window
-- can lose a mandatory ticket: until a job reached the printer or an authorised exception exists, the receipt is pending.
CREATE TABLE "pos_print_policy" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "scope" TEXT NOT NULL,
  "outlet_id" UUID,
  "terminal_id" UUID,
  "mandatory_sale" BOOLEAN NOT NULL DEFAULT false,
  "mandatory_cancellation" BOOLEAN NOT NULL DEFAULT false,
  "mandatory_refund" BOOLEAN NOT NULL DEFAULT false,
  "copies" INTEGER NOT NULL DEFAULT 1,
  "primary_printer" TEXT,
  "fallback_printer" TEXT,
  "updated_by_id" UUID NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_print_policy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_print_policy_scope_chk" CHECK (
    ("scope" = 'COMPANY' AND "outlet_id" IS NULL AND "terminal_id" IS NULL) OR
    ("scope" = 'OUTLET' AND "outlet_id" IS NOT NULL AND "terminal_id" IS NULL) OR
    ("scope" = 'TERMINAL' AND "terminal_id" IS NOT NULL)),
  CONSTRAINT "pos_print_policy_copies_chk" CHECK ("copies" BETWEEN 1 AND 5)
);
CREATE UNIQUE INDEX "pos_print_policy_company_key" ON "pos_print_policy"("company_id") WHERE "scope" = 'COMPANY';
CREATE UNIQUE INDEX "pos_print_policy_outlet_key" ON "pos_print_policy"("company_id","outlet_id") WHERE "scope" = 'OUTLET';
CREATE UNIQUE INDEX "pos_print_policy_terminal_key" ON "pos_print_policy"("company_id","terminal_id") WHERE "scope" = 'TERMINAL';

CREATE TABLE "pos_print_exception" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "receipt_id" UUID NOT NULL,
  "reason" TEXT NOT NULL,
  "created_by_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_print_exception_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_print_exception_receipt_fkey" FOREIGN KEY ("receipt_id") REFERENCES "pos_receipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pos_print_exception_receipt_key" ON "pos_print_exception"("receipt_id");
