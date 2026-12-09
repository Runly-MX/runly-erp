-- Runly Games (Bump F04): finished multiplayer match history (P7) and the company multiplayer switch (P4).
CREATE TABLE "game_match_result" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "game" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "match_key" TEXT NOT NULL,
    "room_code" TEXT NOT NULL,
    "seed" BIGINT NOT NULL,
    "participants" JSONB NOT NULL,
    "standings" JSONB NOT NULL,
    "rounds" INTEGER NOT NULL,
    "winner_user_id" UUID,
    "input_hash" TEXT NOT NULL,
    "final_hash" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_match_result_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "game_match_result_match_key_key" ON "game_match_result"("match_key");
CREATE INDEX "game_match_result_company_id_ended_at_idx" ON "game_match_result"("company_id", "ended_at");

ALTER TABLE "game_match_result" ADD CONSTRAINT "game_match_result_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "game_company_settings" (
    "company_id" UUID NOT NULL,
    "bump_multiplayer" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "game_company_settings_pkey" PRIMARY KEY ("company_id")
);

ALTER TABLE "game_company_settings" ADD CONSTRAINT "game_company_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Only the authenticated server API reads or writes these tables.
ALTER TABLE "game_match_result" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "game_company_settings" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "game_match_result" FROM PUBLIC;
REVOKE ALL ON "game_company_settings" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "game_match_result" FROM anon;
    REVOKE ALL ON "game_company_settings" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "game_match_result" FROM authenticated;
    REVOKE ALL ON "game_company_settings" FROM authenticated;
  END IF;
END $$;
