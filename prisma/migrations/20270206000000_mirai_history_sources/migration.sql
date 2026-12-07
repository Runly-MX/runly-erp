-- MirAI private panel: what each assistant reply read (ERP modules with an access key, other conversations), so the
-- history is hidden when that access is lost. Additive and nullable: old rows have no sources and stay untouched.
ALTER TABLE "chat_mirai_message" ADD COLUMN IF NOT EXISTS "sources" jsonb;
