-- Read-only share links for Home conversations. Additive only. A link shows the conversation's text as the reader's own
-- access allows (the API re-applies it); continuing copies that text into the reader's own new conversation.
CREATE TABLE "home_conversation_shares" (
  "token"           TEXT        NOT NULL PRIMARY KEY CHECK ("token" ~ '^[A-Za-z0-9_-]{32,64}$'),
  "conversation_id" UUID        NOT NULL REFERENCES "chat_conversations" ("id") ON DELETE CASCADE,
  "company_id"      UUID        NOT NULL,
  "created_by"      UUID        NOT NULL,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "revoked_at"      TIMESTAMPTZ
);
CREATE UNIQUE INDEX "home_conversation_shares_active_key" ON "home_conversation_shares" ("conversation_id") WHERE "revoked_at" IS NULL;

ALTER TABLE "home_conversation_shares" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "home_conversation_shares" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "home_conversation_shares" FROM authenticated;
  END IF;
END $$;
