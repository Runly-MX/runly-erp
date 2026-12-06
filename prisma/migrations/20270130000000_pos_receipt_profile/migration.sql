-- F02-D: company receipt profile (basic ticket customization). Versioned; every sale document copies the profile it was
-- issued with, so later edits only affect new documents. The logo is a validated PNG (<= 64 KiB, <= 576 px, no text chunks).
CREATE TABLE "pos_receipt_profile" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "business_name" TEXT,
  "address" TEXT,
  "phone" TEXT,
  "tax_id" TEXT,
  "thanks" TEXT,
  "promo" TEXT,
  "return_policy" TEXT,
  "show_logo" BOOLEAN NOT NULL DEFAULT true,
  "show_sku" BOOLEAN NOT NULL DEFAULT false,
  "show_tax_breakdown" BOOLEAN NOT NULL DEFAULT false,
  "show_cashier" BOOLEAN NOT NULL DEFAULT true,
  "paper_width" INTEGER NOT NULL DEFAULT 58,
  "logo_png" BYTEA,
  "logo_sha256" TEXT,
  "updated_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_receipt_profile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_receipt_profile_paper_chk" CHECK ("paper_width" IN (58, 80)),
  CONSTRAINT "pos_receipt_profile_logo_chk" CHECK (("logo_png" IS NULL) = ("logo_sha256" IS NULL) AND ("logo_png" IS NULL OR octet_length("logo_png") <= 65536))
);
CREATE UNIQUE INDEX "pos_receipt_profile_company_id_key" ON "pos_receipt_profile"("company_id");
