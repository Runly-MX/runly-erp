-- Module Builder lifecycle (phase 5): named immutable revisions, optimistic draft concurrency and an update run log.
ALTER TABLE "module_builder_project" ADD COLUMN "draft_version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "module_builder_revision"
  ADD COLUMN "name" TEXT,
  ADD COLUMN "description" TEXT,
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'PUBLISH',
  ADD COLUMN "source_revision_id" UUID,
  ADD COLUMN "contract_version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "required_features" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN "draft_version" INTEGER,
  ADD CONSTRAINT "module_builder_revision_kind_check" CHECK ("kind" IN ('PUBLISH', 'NAMED', 'RESTORE')),
  ADD CONSTRAINT "module_builder_revision_source_fkey" FOREIGN KEY ("source_revision_id") REFERENCES "module_builder_revision"("id") ON DELETE SET NULL;

-- A saved revision never changes: history is append-only (restoring creates a new draft, never rewrites).
CREATE OR REPLACE FUNCTION module_builder_revision_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW."definition" IS DISTINCT FROM OLD."definition" OR NEW."definition_hash" <> OLD."definition_hash"
     OR NEW."revision_number" <> OLD."revision_number" OR NEW."project_id" <> OLD."project_id" OR NEW."kind" <> OLD."kind"
     OR NEW."name" IS DISTINCT FROM OLD."name" OR NEW."description" IS DISTINCT FROM OLD."description"
     OR NEW."required_features" IS DISTINCT FROM OLD."required_features" OR NEW."contract_version" <> OLD."contract_version" THEN
    RAISE EXCEPTION 'MODULE_BUILDER_REVISION_IMMUTABLE' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END $$;
-- Nor can it be deleted one by one; it only goes away together with its project (the project row is already gone when the cascade runs).
CREATE OR REPLACE FUNCTION module_builder_revision_no_delete() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."module_builder_project" WHERE "id" = OLD."project_id") THEN
    RAISE EXCEPTION 'MODULE_BUILDER_REVISION_IMMUTABLE' USING ERRCODE = '23000';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "module_builder_revision_no_delete_v1" BEFORE DELETE ON "module_builder_revision" FOR EACH ROW EXECUTE FUNCTION module_builder_revision_no_delete();
CREATE TRIGGER "module_builder_revision_immutable_v1" BEFORE UPDATE ON "module_builder_revision" FOR EACH ROW EXECUTE FUNCTION module_builder_revision_immutable();

CREATE TABLE "module_builder_update_run" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "project_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "module_key" TEXT NOT NULL,
  "from_revision_id" UUID,
  "to_revision_id" UUID,
  "kind" TEXT NOT NULL DEFAULT 'PUBLISH',
  "status" TEXT NOT NULL DEFAULT 'RUNNING',
  "phase" TEXT NOT NULL DEFAULT 'PLANNED',
  "plan_hash" TEXT,
  "plan" JSONB,
  "checkpoints" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "reversibility" TEXT,
  "error" TEXT,
  "started_by" UUID,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "heartbeat_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "finished_at" TIMESTAMPTZ,
  CONSTRAINT "module_builder_update_run_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "module_builder_update_run_status_check" CHECK ("status" IN ('RUNNING', 'SUCCEEDED', 'FAILED', 'INTERRUPTED')),
  CONSTRAINT "module_builder_update_run_project_fkey" FOREIGN KEY ("project_id") REFERENCES "module_builder_project"("id") ON DELETE CASCADE
);
-- One update at a time per module: the database, not the application, refuses a second RUNNING run.
CREATE UNIQUE INDEX "module_builder_update_run_one_running" ON "module_builder_update_run" ("module_key") WHERE "status" = 'RUNNING';
CREATE INDEX "module_builder_update_run_project_idx" ON "module_builder_update_run" ("project_id", "started_at" DESC);
