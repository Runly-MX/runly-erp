-- runly.files Papelera (spec 2026-12-23-files-trash-design). Additive.
-- A trashed folder is the one with trashed_at set (the trash root); its descendants stay as they are and are hidden by it.
ALTER TABLE "file_folder" ADD COLUMN IF NOT EXISTS "trashed_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "trashed_by_id" UUID;
CREATE INDEX IF NOT EXISTS "file_folder_company_id_trashed_at_idx" ON "file_folder" ("company_id", "trashed_at") WHERE "trashed_at" IS NOT NULL;

-- Files disabled because their folder went to the trash point at that folder, so restoring it restores exactly them.
ALTER TABLE "file_asset" ADD COLUMN IF NOT EXISTS "trash_folder_id" UUID,
  ADD COLUMN IF NOT EXISTS "trashed_by_id" UUID;
CREATE INDEX IF NOT EXISTS "file_asset_trash_folder_id_idx" ON "file_asset" ("trash_folder_id") WHERE "trash_folder_id" IS NOT NULL;

-- A file in the trash keeps its OCR result and display copy so restoring it needs no reprocessing. Search and content
-- routes already require file_asset.enabled; a permanent delete still cascades the content rows.
CREATE OR REPLACE FUNCTION runly_content.invalidate_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.content_revision IS DISTINCT FROM OLD.content_revision
    OR NEW.object_key IS DISTINCT FROM OLD.object_key
    OR NEW.bucket IS DISTINCT FROM OLD.bucket
    OR NEW.checksum IS DISTINCT FROM OLD.checksum
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id THEN
    DELETE FROM runly_content.job WHERE file_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
