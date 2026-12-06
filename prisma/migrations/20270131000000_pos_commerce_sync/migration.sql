-- F02-E: commercial synchronization of offline terminals, reconciliation and revoked-device recovery. Additive only:
-- no existing row, amount, folio or receipt number is touched. Device ids become the central ids of what they create
-- (sale -> pos_order.id, cash session -> pos_session.id), so a replay can never mint a second copy.

ALTER TABLE "offline_device" ADD COLUMN "revocation_kind" TEXT;
ALTER TABLE "offline_device" ADD CONSTRAINT "offline_device_revocation_kind_chk"
  CHECK ("revocation_kind" IS NULL OR "revocation_kind" IN ('ADMINISTRATIVE','LOST','COMPROMISED'));

-- Original operation time stays in opened_at/paid_at; imported_at is when the instance learned about it.
ALTER TABLE "pos_order" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'ONLINE', ADD COLUMN "device_id" UUID, ADD COLUMN "imported_at" TIMESTAMP(3);
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_source_chk" CHECK ("source" IN ('ONLINE','OFFLINE_DEVICE'));
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_offline_device_chk" CHECK ("source" = 'ONLINE' OR ("device_id" IS NOT NULL AND "imported_at" IS NOT NULL));
ALTER TABLE "pos_session" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'ONLINE', ADD COLUMN "device_id" UUID, ADD COLUMN "imported_at" TIMESTAMP(3);
ALTER TABLE "pos_session" ADD CONSTRAINT "pos_session_source_chk" CHECK ("source" IN ('ONLINE','OFFLINE_DEVICE'));
ALTER TABLE "pos_session" ADD CONSTRAINT "pos_session_offline_device_chk" CHECK ("source" = 'ONLINE' OR ("device_id" IS NOT NULL AND "imported_at" IS NOT NULL));
ALTER TABLE "pos_cash_movement" ADD COLUMN "source_op_id" UUID;
CREATE UNIQUE INDEX "pos_cash_movement_source_op_key" ON "pos_cash_movement"("company_id","source_op_id") WHERE "source_op_id" IS NOT NULL;

-- Durable inbox: every commercial operation a device delivered, with its exact content and final state. The state and
-- the business effects are written in ONE transaction. A second copy with different content under the same op id is
-- kept as its own row (never overwrites the first) and goes to reconciliation.
CREATE TABLE "pos_commerce_inbox" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "device_id" UUID NOT NULL,
  "terminal_id" UUID,
  "op_id" UUID NOT NULL,
  "op_type" TEXT NOT NULL,
  "entity_id" UUID NOT NULL,
  "seq" INTEGER NOT NULL,
  "payload_hash" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "attachments" JSONB,
  "depends_on" UUID[] NOT NULL DEFAULT '{}',
  "state" TEXT NOT NULL,
  "reason_code" TEXT,
  "reason" TEXT,
  "severity" TEXT,
  "central_ref" TEXT,
  "channel" TEXT NOT NULL DEFAULT 'SYNC',
  "recovery_id" UUID,
  "local_at" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "ack" JSONB,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "applied_at" TIMESTAMP(3),
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_commerce_inbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_commerce_inbox_type_chk" CHECK ("op_type" IN ('SALE','CASH_SESSION_OPEN','CASH_MOVEMENT','CASH_SESSION_CLOSE')),
  CONSTRAINT "pos_commerce_inbox_state_chk" CHECK ("state" IN ('RECEIVED','WAITING_DEPENDENCY','APPLIED','DUPLICATE','RECONCILE','RESOLVED','REJECTED_INTEGRITY','REJECTED_AUTH')),
  CONSTRAINT "pos_commerce_inbox_channel_chk" CHECK ("channel" IN ('SYNC','RECOVERY')),
  CONSTRAINT "pos_commerce_inbox_hash_chk" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "pos_commerce_inbox_seq_chk" CHECK ("seq" >= 1)
);
CREATE UNIQUE INDEX "pos_commerce_inbox_op_content_key" ON "pos_commerce_inbox"("company_id","op_id","payload_hash");
CREATE INDEX "pos_commerce_inbox_company_id_state_idx" ON "pos_commerce_inbox"("company_id","state");
CREATE INDEX "pos_commerce_inbox_device_id_seq_idx" ON "pos_commerce_inbox"("device_id","seq");

-- Every reconciliation decision, forever (who, when, why, from which state to which).
CREATE TABLE "pos_commerce_resolution" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "inbox_id" UUID NOT NULL,
  "action" TEXT NOT NULL,
  "from_state" TEXT NOT NULL,
  "to_state" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "actor_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_commerce_resolution_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_commerce_resolution_action_chk" CHECK ("action" IN ('RETRY','ACCEPT_REVIEWED','REJECT','NOTE')),
  CONSTRAINT "pos_commerce_resolution_note_chk" CHECK (length("note") BETWEEN 3 AND 500),
  CONSTRAINT "pos_commerce_resolution_inbox_id_fkey" FOREIGN KEY ("inbox_id") REFERENCES "pos_commerce_inbox"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "pos_commerce_resolution_inbox_id_idx" ON "pos_commerce_resolution"("inbox_id");

-- Revoked-device recovery: an administrator authorizes ONE export of a revoked device. The device encrypts its pending
-- operations to the recovery public key (X25519) and signs the package with its own key; the private half never
-- leaves the instance. Delivery by network or file goes through the same importer (channel RECOVERY).
CREATE TABLE "pos_commerce_recovery" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "device_id" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'AUTHORIZED',
  "reason" TEXT NOT NULL,
  "recovery_public_key" TEXT NOT NULL,
  "recovery_secret" TEXT NOT NULL,
  "authorized_by" UUID NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "package_hash" TEXT,
  "received_ops" INTEGER,
  "summary" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_commerce_recovery_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_commerce_recovery_status_chk" CHECK ("status" IN ('AUTHORIZED','IMPORTED','CANCELLED')),
  CONSTRAINT "pos_commerce_recovery_reason_chk" CHECK (length("reason") BETWEEN 3 AND 500)
);
CREATE INDEX "pos_commerce_recovery_company_id_device_id_idx" ON "pos_commerce_recovery"("company_id","device_id");

-- Not for public clients (PostgREST): only the API's owner role reads or writes these tables.
ALTER TABLE "pos_commerce_inbox" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_commerce_resolution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_commerce_recovery" ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "pos_commerce_inbox", "pos_commerce_resolution", "pos_commerce_recovery" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "pos_commerce_inbox", "pos_commerce_resolution", "pos_commerce_recovery" FROM authenticated;
  END IF;
END $$;
