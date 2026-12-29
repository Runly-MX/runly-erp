-- Deleting a kitchen station. NULL: alive; a date: gone from every list (the row stays so past tickets keep its name). Additive only.
ALTER TABLE "pos_kitchen_station" ADD COLUMN "deleted_at" TIMESTAMPTZ(6);
