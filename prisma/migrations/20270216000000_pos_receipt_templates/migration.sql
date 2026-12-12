-- F05-B: Ticket Designer (receipt templates, immutable published versions, assignments by document type and scope).
CREATE TABLE "pos_receipt_template" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "document_type" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "draft_body" JSONB NOT NULL,
  "draft_revision" INTEGER NOT NULL DEFAULT 1,
  "published_version" INTEGER,
  "origin" TEXT,
  "created_by_id" UUID,
  "updated_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_receipt_template_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_receipt_template_status_check" CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'ARCHIVED'))
);
CREATE INDEX "pos_receipt_template_company_id_document_type_idx" ON "pos_receipt_template"("company_id", "document_type");

CREATE TABLE "pos_receipt_template_version" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "template_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "document_type" TEXT NOT NULL,
  "paper" INTEGER NOT NULL,
  "body" JSONB NOT NULL,
  "sha256" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'PUBLISHED',
  "published_by_id" UUID,
  "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_receipt_template_version_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_receipt_template_version_state_check" CHECK ("state" IN ('PUBLISHED', 'SUPERSEDED')),
  CONSTRAINT "pos_receipt_template_version_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "pos_receipt_template"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pos_receipt_template_version_template_id_version_key" ON "pos_receipt_template_version"("template_id", "version");
CREATE INDEX "pos_receipt_template_version_company_id_sha256_idx" ON "pos_receipt_template_version"("company_id", "sha256");

-- A published version is evidence for every document printed with it: its content never changes.
CREATE FUNCTION pos_receipt_template_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'RECEIPT_TEMPLATE_VERSION_IMMUTABLE'; END IF;
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.template_id IS DISTINCT FROM OLD.template_id OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.document_type IS DISTINCT FROM OLD.document_type THEN
    RAISE EXCEPTION 'RECEIPT_TEMPLATE_VERSION_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_receipt_template_version_immutable BEFORE UPDATE OR DELETE ON "pos_receipt_template_version" FOR EACH ROW EXECUTE FUNCTION pos_receipt_template_version_immutable();

CREATE TABLE "pos_receipt_template_assignment" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "document_type" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "scope_id" TEXT NOT NULL DEFAULT '',
  "template_id" UUID NOT NULL,
  "pinned_version" INTEGER,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updated_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_receipt_template_assignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_receipt_template_assignment_scope_check" CHECK ("scope" IN ('COMPANY', 'OUTLET', 'TERMINAL'))
);
CREATE UNIQUE INDEX "pos_receipt_template_assignment_company_id_document_type_scope_scope_id_key" ON "pos_receipt_template_assignment"("company_id", "document_type", "scope", "scope_id");
