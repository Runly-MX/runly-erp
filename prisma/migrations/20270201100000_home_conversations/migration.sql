-- Home 3 C1: the Home's conversations are MirAI conversations (type 'mirai') on their own surface, so Chat's inbox,
-- Chat search and the enterprise search can leave them out. Additive only: every existing conversation stays 'chat'.

ALTER TABLE "chat_conversations" ADD COLUMN "surface" TEXT NOT NULL DEFAULT 'chat';
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_surface_check"
  CHECK ("surface" IN ('chat', 'home'));
ALTER TABLE "chat_conversations" ADD CONSTRAINT "chat_conversations_home_is_mirai_check"
  CHECK ("surface" = 'chat' OR "type" = 'mirai');

-- The Home history: one person's conversations in one company, newest activity first.
CREATE INDEX "chat_conversations_home_owner_idx"
  ON "chat_conversations" ("company_id", "created_by_user_id", (COALESCE("last_message_at", "created_at")) DESC, "id" DESC)
  WHERE "surface" = 'home' AND "deleted_at" IS NULL;

-- A retried or replayed turn finds the message it already stored instead of writing a second one. client_key leads the
-- index so a retried first turn (no conversation id yet) finds the conversation it already created.
ALTER TABLE "chat_messages" ADD COLUMN "client_key" TEXT;
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_client_key_check"
  CHECK ("client_key" IS NULL OR "client_key" ~ '^[A-Za-z0-9_:-]{8,80}$');
CREATE UNIQUE INDEX "chat_messages_client_key_conversation_key"
  ON "chat_messages" ("client_key", "conversation_id") WHERE "client_key" IS NOT NULL;

-- Structured memory of one conversation (what is being asked, active plan, attachment references). Kept apart from the
-- messages: the visible history is never rewritten, and `version` lets two devices notice they raced.
CREATE TABLE "chat_conversation_memory" (
  "conversation_id"         UUID        NOT NULL PRIMARY KEY REFERENCES "chat_conversations" ("id") ON DELETE CASCADE,
  "company_id"              UUID        NOT NULL,
  "owner_profile_id"        UUID        NOT NULL,
  "state"                   JSONB       NOT NULL DEFAULT '{}'::jsonb,
  "summary"                 TEXT,
  "summary_upto_message_id" UUID,
  "version"                 INTEGER     NOT NULL DEFAULT 0,
  "updated_at"              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX "chat_conversation_memory_owner_idx" ON "chat_conversation_memory" ("company_id", "owner_profile_id");

-- Not for public clients (PostgREST): only the API's owner role reads or writes it.
ALTER TABLE "chat_conversation_memory" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "chat_conversation_memory" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "chat_conversation_memory" FROM authenticated;
  END IF;
END $$;
