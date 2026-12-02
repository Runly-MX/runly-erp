-- Module Builder phase 6: content-addressed artifacts, per-company activation and persistent backfill jobs.
CREATE TABLE "module_builder_artifact" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "project_id" UUID NOT NULL,
  "module_key" TEXT NOT NULL,
  "revision_id" UUID,
  "content_hash" TEXT NOT NULL,
  "file_manifest" JSONB NOT NULL,
  "file_count" INTEGER NOT NULL,
  "provenance" JSONB NOT NULL,
  "contract_version" INTEGER NOT NULL DEFAULT 1,
  "required_features" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" TEXT NOT NULL DEFAULT 'CANDIDATE',
  "created_by" UUID,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "activated_at" TIMESTAMPTZ,
  "revoked_at" TIMESTAMPTZ,
  "revoked_reason" TEXT,
  CONSTRAINT "module_builder_artifact_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "module_builder_artifact_status_check" CHECK ("status" IN ('CANDIDATE', 'ACTIVE', 'SUPERSEDED', 'REVOKED')),
  CONSTRAINT "module_builder_artifact_hash_check" CHECK ("content_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "module_builder_artifact_project_fkey" FOREIGN KEY ("project_id") REFERENCES "module_builder_project"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "module_builder_artifact_module_hash" ON "module_builder_artifact" ("module_key", "content_hash");
-- At most one ACTIVE artifact per module (the database decides, not the application).
CREATE UNIQUE INDEX "module_builder_artifact_one_active" ON "module_builder_artifact" ("module_key") WHERE "status" = 'ACTIVE';
CREATE INDEX "module_builder_artifact_project_idx" ON "module_builder_artifact" ("project_id", "created_at" DESC);

-- The content of an artifact never changes; only its lifecycle status does. It is deleted only with its project.
CREATE OR REPLACE FUNCTION module_builder_artifact_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW."content_hash" <> OLD."content_hash" OR NEW."file_manifest" IS DISTINCT FROM OLD."file_manifest" OR NEW."provenance" IS DISTINCT FROM OLD."provenance"
     OR NEW."module_key" <> OLD."module_key" OR NEW."project_id" <> OLD."project_id" OR NEW."revision_id" IS DISTINCT FROM OLD."revision_id"
     OR NEW."contract_version" <> OLD."contract_version" OR NEW."required_features" IS DISTINCT FROM OLD."required_features" OR NEW."file_count" <> OLD."file_count" THEN
    RAISE EXCEPTION 'MODULE_BUILDER_ARTIFACT_IMMUTABLE' USING ERRCODE = '23000';
  END IF;
  IF OLD."status" = 'REVOKED' AND NEW."status" <> 'REVOKED' THEN
    RAISE EXCEPTION 'MODULE_BUILDER_ARTIFACT_REVOKED_FINAL' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "module_builder_artifact_immutable_v1" BEFORE UPDATE ON "module_builder_artifact" FOR EACH ROW EXECUTE FUNCTION module_builder_artifact_immutable();
CREATE OR REPLACE FUNCTION module_builder_artifact_no_delete() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."module_builder_project" WHERE "id" = OLD."project_id") THEN
    RAISE EXCEPTION 'MODULE_BUILDER_ARTIFACT_IMMUTABLE' USING ERRCODE = '23000';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER "module_builder_artifact_no_delete_v1" BEFORE DELETE ON "module_builder_artifact" FOR EACH ROW EXECUTE FUNCTION module_builder_artifact_no_delete();

CREATE TABLE "module_company_activation" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "module_key" TEXT NOT NULL,
  "artifact_id" UUID,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "stage" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "verified_at" TIMESTAMPTZ,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "module_company_activation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "module_company_activation_status_check" CHECK ("status" IN ('PENDING', 'ACTIVE', 'HELD', 'FAILED')),
  CONSTRAINT "module_company_activation_artifact_fkey" FOREIGN KEY ("artifact_id") REFERENCES "module_builder_artifact"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX "module_company_activation_company_module" ON "module_company_activation" ("company_id", "module_key");

CREATE TABLE "module_backfill_job" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "module_key" TEXT NOT NULL,
  "table_name" TEXT NOT NULL,
  "formulas" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "rollups" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "rollups_done" BOOLEAN NOT NULL DEFAULT false,
  "cursor" UUID,
  "scanned" INTEGER NOT NULL DEFAULT 0,
  "updated" INTEGER NOT NULL DEFAULT 0,
  "batch_size" INTEGER NOT NULL DEFAULT 500,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "heartbeat_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "finished_at" TIMESTAMPTZ,
  CONSTRAINT "module_backfill_job_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "module_backfill_job_status_check" CHECK ("status" IN ('PENDING', 'RUNNING', 'DONE', 'FAILED'))
);
-- One unfinished backfill per table: concurrent updates cannot interleave two recalculations.
CREATE UNIQUE INDEX "module_backfill_job_one_open" ON "module_backfill_job" ("module_key", "table_name") WHERE "status" IN ('PENDING', 'RUNNING');
CREATE INDEX "module_backfill_job_module_idx" ON "module_backfill_job" ("module_key", "created_at" DESC);
