-- F02-A: additive commercial foundation (ADR-05). Nothing existing is renumbered or dropped; legacy
-- pos_receipt.receipt_number keeps its counter. Series are opt-in per terminal.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE "pos_receipt_series" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "outlet_id" UUID NOT NULL,
  "terminal_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "generation" INTEGER NOT NULL DEFAULT 1,
  "issuer" TEXT NOT NULL DEFAULT 'SERVER',
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "next_number" BIGINT NOT NULL DEFAULT 1,
  "max_number" BIGINT NOT NULL DEFAULT 99999999,
  "restore_epoch" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3),
  CONSTRAINT "pos_receipt_series_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_receipt_series_code_chk" CHECK ("code" ~ '^[A-Z0-9]{1,8}(-[A-Z0-9]{1,8}){0,2}$'),
  CONSTRAINT "pos_receipt_series_issuer_chk" CHECK ("issuer" IN ('SERVER','DEVICE')),
  CONSTRAINT "pos_receipt_series_status_chk" CHECK ("status" IN ('ACTIVE','REVOKED','RETIRED')),
  CONSTRAINT "pos_receipt_series_range_chk" CHECK ("next_number" >= 1 AND "max_number" >= 1 AND "next_number" <= "max_number" + 1),
  CONSTRAINT "pos_receipt_series_terminal_id_fkey" FOREIGN KEY ("terminal_id") REFERENCES "pos_terminal"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
-- The visible folio is "<code>-<number>": a code is unique per company for good, whatever the outlet or terminal is later called.
CREATE UNIQUE INDEX "pos_receipt_series_company_id_code_key" ON "pos_receipt_series"("company_id","code");
CREATE UNIQUE INDEX "pos_receipt_series_one_active_key" ON "pos_receipt_series"("terminal_id","issuer") WHERE "status" = 'ACTIVE';
CREATE INDEX "pos_receipt_series_company_id_outlet_id_idx" ON "pos_receipt_series"("company_id","outlet_id");

-- A device-issued series is consumed from leased ranges; leases of one series can never overlap.
CREATE TABLE "pos_folio_lease" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "series_id" UUID NOT NULL,
  "device_id" UUID,
  "epoch" INTEGER NOT NULL DEFAULT 0,
  "range_from" BIGINT NOT NULL,
  "range_to" BIGINT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMP(3),
  CONSTRAINT "pos_folio_lease_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_folio_lease_range_chk" CHECK ("range_from" >= 1 AND "range_to" >= "range_from"),
  CONSTRAINT "pos_folio_lease_status_chk" CHECK ("status" IN ('ACTIVE','REVOKED')),
  CONSTRAINT "pos_folio_lease_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "pos_receipt_series"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Revoked leases keep blocking their numbers: a folio that may have been issued is never granted again.
  CONSTRAINT "pos_folio_lease_no_overlap" EXCLUDE USING gist ("series_id" WITH =, int8range("range_from","range_to",'[]') WITH &&)
);

-- Permanent commercial identity: never expires (unlike the generic 30-day idempotency keys).
CREATE TABLE "pos_commercial_identity" (
  "company_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "id" UUID NOT NULL,
  "op_id" UUID NOT NULL,
  "device_id" UUID,
  "terminal_id" UUID,
  "payload_hash" TEXT NOT NULL,
  "folio_text" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_commercial_identity_pkey" PRIMARY KEY ("company_id","kind","id"),
  CONSTRAINT "pos_commercial_identity_kind_chk" CHECK ("kind" IN ('SALE','ORDER','PAYMENT','CASH_SESSION','CASH_MOVEMENT','REFUND','RECEIPT')),
  CONSTRAINT "pos_commercial_identity_hash_chk" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "pos_commercial_identity_company_id_op_id_key" ON "pos_commercial_identity"("company_id","op_id");
CREATE UNIQUE INDEX "pos_commercial_identity_folio_key" ON "pos_commercial_identity"("company_id","kind","folio_text") WHERE "folio_text" IS NOT NULL;

ALTER TABLE "pos_receipt" ADD COLUMN "series_id" UUID, ADD COLUMN "folio_number" BIGINT, ADD COLUMN "folio_text" TEXT, ADD COLUMN "source_receipt_id" UUID;
-- Reprints reuse the original folio on screen but are not new documents; only originals are unique.
CREATE UNIQUE INDEX "pos_receipt_folio_text_key" ON "pos_receipt"("company_id","folio_text") WHERE "folio_text" IS NOT NULL AND "kind" <> 'REPRINT';
