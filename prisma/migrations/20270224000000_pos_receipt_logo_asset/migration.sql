-- F05-C0 R04/R05: immutable, per-company history of receipt logos keyed by content hash.
CREATE TABLE "pos_receipt_logo_asset" (
  "company_id" UUID NOT NULL,
  "sha256" TEXT NOT NULL,
  "png" BYTEA NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_receipt_logo_asset_pkey" PRIMARY KEY ("company_id","sha256"),
  CONSTRAINT "pos_receipt_logo_asset_sha_chk" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
-- Existing profiles: keep the logo currently published so it is recoverable from now on.
INSERT INTO "pos_receipt_logo_asset" ("company_id","sha256","png")
  SELECT "company_id","logo_sha256","logo_png" FROM "pos_receipt_profile" WHERE "logo_png" IS NOT NULL AND "logo_sha256" ~ '^[0-9a-f]{64}$'
  ON CONFLICT DO NOTHING;
