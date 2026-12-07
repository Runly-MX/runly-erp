-- MirAI 2.0 D-MT: per-company AI administration. Additive on top of 20270204000000_ai_gateway_budget (never edited).
-- Existing instance rows keep their meaning: company_id NULL = instance scope, so nothing is re-sealed or deleted.
-- No existing company is given a row here: a company without a row follows the instance default (inherit), exactly
-- the behaviour before this migration. Nothing paid is activated.

-- Credentials: one per (scope, provider). id is the non-secret reference kept in telemetry.
ALTER TABLE "ai_credential" ADD COLUMN "id" uuid NOT NULL DEFAULT uuidv7();
ALTER TABLE "ai_credential" ADD COLUMN "company_id" uuid REFERENCES "company"("id") ON DELETE CASCADE;
ALTER TABLE "ai_credential" ADD COLUMN "enabled" boolean NOT NULL DEFAULT true;
ALTER TABLE "ai_credential" DROP CONSTRAINT "ai_credential_pkey";
ALTER TABLE "ai_credential" DROP CONSTRAINT "ai_credential_variant_check";
ALTER TABLE "ai_credential" ADD CONSTRAINT "ai_credential_variant_check" CHECK ("variant" IN ('openrouter', 'vercel', 'groq'));
ALTER TABLE "ai_credential" ADD PRIMARY KEY ("id");
CREATE UNIQUE INDEX "ai_credential_instance_uq" ON "ai_credential" ("variant") WHERE "company_id" IS NULL;
CREATE UNIQUE INDEX "ai_credential_company_uq" ON "ai_credential" ("company_id", "variant") WHERE "company_id" IS NOT NULL;

-- Company mode: inherit (instance configuration, optional monthly quota), custom (own settings and keys), disabled.
CREATE TABLE "ai_company_config" (
  "company_id" uuid PRIMARY KEY REFERENCES "company"("id") ON DELETE CASCADE,
  "mode" text NOT NULL DEFAULT 'inherit' CHECK ("mode" IN ('inherit', 'custom', 'disabled')),
  "settings" jsonb,
  "quota_usd" text CHECK ("quota_usd" IS NULL OR "quota_usd" ~ '^\d{1,5}(\.\d{1,2})?$'),
  "updated_by" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

-- Spend: which budget the single row counts against, and where its configuration came from.
--   credential_scope 'instance': counts against the instance budget AND the company quota (if any), under one lock.
--   credential_scope 'company':  counts only against that company's own budget.
ALTER TABLE "ai_spend" ADD COLUMN "credential_scope" text NOT NULL DEFAULT 'instance' CHECK ("credential_scope" IN ('instance', 'company'));
ALTER TABLE "ai_spend" ADD COLUMN "config_source" text NOT NULL DEFAULT 'instance' CHECK ("config_source" IN ('instance', 'inherit', 'custom'));
ALTER TABLE "ai_spend" ADD COLUMN "credential_id" uuid;
CREATE INDEX "ai_spend_company_period_idx" ON "ai_spend" ("company_id", "period", "credential_scope");

DO $$
BEGIN
  EXECUTE 'ALTER TABLE public."ai_company_config" ENABLE ROW LEVEL SECURITY';
  EXECUTE 'REVOKE ALL ON public."ai_company_config" FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE 'REVOKE ALL ON public."ai_company_config" FROM anon'; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE 'REVOKE ALL ON public."ai_company_config" FROM authenticated'; END IF;
END $$;
