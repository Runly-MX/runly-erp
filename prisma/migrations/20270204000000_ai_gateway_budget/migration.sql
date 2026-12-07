-- MirAI 2.0 Block D: Gateway credentials and the monthly AI budget ledger. Instance-level tables, reached only by the
-- API with its own role (RLS on, nothing granted to anon/authenticated). Raw SQL only (no Prisma model).

-- Gateway keys sealed with AES-256-GCM (AI_CREDENTIAL_KEYS lives outside the database). One row per variant.
CREATE TABLE "ai_credential" (
  "variant" text PRIMARY KEY CHECK ("variant" IN ('openrouter', 'vercel')),
  "key_id" text NOT NULL,
  "nonce" bytea NOT NULL,
  "ciphertext" bytea NOT NULL,
  "tag" bytea NOT NULL,
  "fingerprint" text NOT NULL,
  "updated_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

-- One row per paid operation (a MirAI turn with all its rounds, or one call of another feature). Amounts in
-- micro-USD (bigint). The period is YYYY-MM in the budget time zone. Charge of a row:
--   reserved/uncertain -> greatest(reserved, greatest(estimated, reported) + uncertain)
--   settled            -> coalesce(reconciled, reported when every call reported it, greatest(estimated, reported)) + uncertain
--   released           -> 0 (nothing was sent)
CREATE TABLE "ai_spend" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "period" text NOT NULL CHECK ("period" ~ '^\d{4}-\d{2}$'),
  "company_id" uuid REFERENCES "company"("id") ON DELETE SET NULL,
  "feature" text NOT NULL,
  "task" text NOT NULL,
  "provider" text NOT NULL,
  "gateway" text,
  "model" text NOT NULL,
  "status" text NOT NULL DEFAULT 'reserved' CHECK ("status" IN ('reserved', 'settled', 'uncertain', 'released')),
  "reserved_micro" bigint NOT NULL CHECK ("reserved_micro" >= 0),
  "estimated_micro" bigint NOT NULL DEFAULT 0 CHECK ("estimated_micro" >= 0),
  "reported_micro" bigint CHECK ("reported_micro" >= 0),
  "reconciled_micro" bigint CHECK ("reconciled_micro" >= 0),
  "uncertain_micro" bigint NOT NULL DEFAULT 0 CHECK ("uncertain_micro" >= 0),
  "calls" integer NOT NULL DEFAULT 0,
  "reported_calls" integer NOT NULL DEFAULT 0,
  "input_tokens" bigint,
  "output_tokens" bigint,
  "generation_ids" text[] NOT NULL DEFAULT '{}',
  "failure" text,
  "reconcile_attempts" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "settled_at" timestamptz
);
CREATE INDEX "ai_spend_period_status_idx" ON "ai_spend" ("period", "status");
CREATE INDEX "ai_spend_reserved_idx" ON "ai_spend" ("updated_at") WHERE "status" = 'reserved';
CREATE INDEX "ai_spend_reconcile_idx" ON "ai_spend" ("settled_at")
  WHERE "status" = 'settled' AND "reconciled_micro" IS NULL AND "reconcile_attempts" < 3;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_credential', 'ai_spend'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t); END IF;
  END LOOP;
END $$;
