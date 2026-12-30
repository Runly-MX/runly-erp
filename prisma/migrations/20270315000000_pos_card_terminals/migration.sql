-- Card terminals: the company's provider account (credentials encrypted), its terminals and every charge or refund sent to one.
-- New tables only.
CREATE TABLE "pos_card_account" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "encrypted_token" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "checked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_card_account_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pos_card_account_company_id_provider_key" ON "pos_card_account"("company_id", "provider");

CREATE TABLE "pos_card_reader" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "external_id" TEXT NOT NULL,
  "mode" TEXT,
  "terminal_id" UUID,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_card_reader_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_card_reader_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "pos_card_account"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pos_card_reader_account_id_external_id_key" ON "pos_card_reader"("account_id", "external_id");
CREATE UNIQUE INDEX "pos_card_reader_terminal_id_key" ON "pos_card_reader"("terminal_id");
CREATE INDEX "pos_card_reader_company_id_idx" ON "pos_card_reader"("company_id");

CREATE TABLE "pos_card_charge" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "reader_id" UUID NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'CHARGE',
  "state" TEXT NOT NULL DEFAULT 'PENDING',
  "parent_id" UUID,
  "terminal_id" UUID,
  "order_id" UUID,
  "device_id" UUID,
  "attempt_id" TEXT,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'MXN',
  "external_id" TEXT,
  "external_payment_id" TEXT,
  "code" TEXT,
  "last4" TEXT,
  "brand" TEXT,
  "failure_code" TEXT,
  "note" TEXT,
  "payment_id" UUID,
  "refund_id" UUID,
  "requested_by_id" UUID,
  "decided_by_id" UUID,
  "approved_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_card_charge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_card_charge_reader_id_fkey" FOREIGN KEY ("reader_id") REFERENCES "pos_card_reader"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_card_charge_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "pos_card_charge"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_card_charge_kind_check" CHECK ("kind" IN ('CHARGE', 'REFUND')),
  CONSTRAINT "pos_card_charge_state_check" CHECK ("state" IN ('PENDING', 'WAITING', 'APPROVED', 'DECLINED', 'CANCELLED', 'EXPIRED', 'REVIEW')),
  CONSTRAINT "pos_card_charge_amount_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "pos_card_charge_payment_id_key" ON "pos_card_charge"("payment_id");
CREATE INDEX "pos_card_charge_company_id_state_created_at_idx" ON "pos_card_charge"("company_id", "state", "created_at");
CREATE INDEX "pos_card_charge_order_id_idx" ON "pos_card_charge"("order_id");
CREATE INDEX "pos_card_charge_device_id_attempt_id_idx" ON "pos_card_charge"("device_id", "attempt_id");
CREATE INDEX "pos_card_charge_parent_id_idx" ON "pos_card_charge"("parent_id");
-- One charge at a time on a terminal, whatever two registers ask for at the same moment.
CREATE UNIQUE INDEX "pos_card_charge_reader_open_key" ON "pos_card_charge"("reader_id") WHERE "kind" = 'CHARGE' AND "state" IN ('PENDING', 'WAITING');
-- One refund of a charge in flight at a time: two clicks never return the money twice.
CREATE UNIQUE INDEX "pos_card_charge_refund_open_key" ON "pos_card_charge"("parent_id") WHERE "kind" = 'REFUND' AND "state" = 'PENDING';

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['pos_card_account','pos_card_reader','pos_card_charge'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY pos_card_backend_only ON %I AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false)',t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC',t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I',t,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
