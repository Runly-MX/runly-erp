-- Runly Bump F05: opt-in company leaderboards and the Founder Preview member list (spec 2026-12-09 F05 §5, §10).
ALTER TABLE "game_company_settings" ADD COLUMN "leaderboards" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "game_company_settings" ADD COLUMN "preview_user_ids" JSONB NOT NULL DEFAULT '[]';
