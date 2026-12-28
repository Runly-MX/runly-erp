-- When each kind of document became mandatory ({"SALE": iso, ...}), so a rule turned on mid-shift only asks for what comes after it.
-- A kind without a date (rules saved before this column) keeps counting the whole shift. Additive only.
ALTER TABLE "pos_print_policy" ADD COLUMN "mandatory_since" JSONB;
