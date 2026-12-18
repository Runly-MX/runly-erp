-- AirFlow D2 photos: each catalog row may name its product cover ("<assetId>.<revision>"); the register keeps a
-- bounded, SHA-256 verified cache of small WebP thumbnails so the grid shows photos offline. Photos are public
-- commercial data (not sealed); a missing or broken photo only means the monogram is shown.
ALTER TABLE catalog_item ADD COLUMN image_ref TEXT;
ALTER TABLE catalog_stage_item ADD COLUMN image_ref TEXT;
CREATE TABLE catalog_image (
  company_id TEXT NOT NULL,
  ref TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  bytes BLOB NOT NULL,
  size INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL,
  PRIMARY KEY (company_id, ref)
);
CREATE INDEX catalog_image_used ON catalog_image(company_id, used_at);
-- A photo the instance refused or that failed verification is not asked for again until retry_at.
CREATE TABLE catalog_image_miss (
  company_id TEXT NOT NULL,
  ref TEXT NOT NULL,
  retry_at INTEGER NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY (company_id, ref)
);
