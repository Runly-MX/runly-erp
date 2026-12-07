-- Home 3 Block C (MirAI memory, hybrid conversations, AI telemetry M1.0). Additive only.

-- AI usage per MirAI operation. NULL means "not reported/unknown", never zero. usage_source says whether the token
-- columns hold what the provider reported (all calls / some calls) or only an estimate exists. ai_calls keeps one
-- entry per model call (task, provider, model, tokens, ms, attempts; no prompt or content), so the classifier's
-- usage stays separable. context: what the Context Builder selected (section estimates, dropped counts), no content.
ALTER TABLE "chat_mirai_run"
  ADD COLUMN "feature" TEXT,
  ADD COLUMN "provider" TEXT,
  ADD COLUMN "input_tokens" INTEGER,
  ADD COLUMN "output_tokens" INTEGER,
  ADD COLUMN "reasoning_tokens" INTEGER,
  ADD COLUMN "cached_tokens" INTEGER,
  ADD COLUMN "total_tokens" INTEGER,
  ADD COLUMN "usage_source" TEXT,
  ADD COLUMN "estimated_input_tokens" INTEGER,
  ADD COLUMN "call_count" SMALLINT,
  ADD COLUMN "retries" SMALLINT,
  ADD COLUMN "classifier" TEXT,
  ADD COLUMN "cancelled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "ai_calls" JSONB,
  ADD COLUMN "context" JSONB;
-- A MirAI turn cancelled or refused before its Home conversation existed is still recorded (with no conversation).
ALTER TABLE "chat_mirai_run" ALTER COLUMN "conversation_id" DROP NOT NULL;
ALTER TABLE "chat_mirai_run" ADD CONSTRAINT "chat_mirai_run_usage_source_check"
  CHECK ("usage_source" IS NULL OR "usage_source" IN ('reported', 'partial', 'estimated', 'none'));

-- Retention of deleted Home conversations: the purge job reads them by deletion time.
CREATE INDEX "chat_conversations_home_deleted_idx"
  ON "chat_conversations" ("deleted_at")
  WHERE "surface" = 'home' AND "deleted_at" IS NOT NULL;
