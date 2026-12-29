-- Deleting a branch, a register or a payment method. NULL: alive; a future date: deleted, recoverable until then;
-- a past date: gone from every list for good (the row stays so past sales keep its name). Additive only.
ALTER TABLE "pos_outlet" ADD COLUMN "deletes_at" TIMESTAMPTZ(6);
ALTER TABLE "pos_terminal" ADD COLUMN "deletes_at" TIMESTAMPTZ(6);
ALTER TABLE "pos_payment_method" ADD COLUMN "deletes_at" TIMESTAMPTZ(6);
