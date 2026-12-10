-- F03-C: Edge-to-central synchronization. Additive only: no existing row, envelope, ack or event is modified.
-- Central: registry, delegations, stock/folio delegations, durable receipts. Edge: verified acks, applied stock, releases.
BEGIN;

-- CreateTable
CREATE TABLE "edge_installation" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "edge_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'PENDING_ENROLLMENT',
    "revocation_kind" TEXT,
    "revoked_at" TIMESTAMP(3),
    "revoked_by" UUID,
    "revoke_reason" TEXT,
    "enrollment_hash" TEXT,
    "enrollment_expires_at" TIMESTAMP(3),
    "root_key" TEXT,
    "signing_key" TEXT,
    "signing_kid" TEXT,
    "ca_fingerprint" TEXT,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "protocol_version" TEXT,
    "edge_version" TEXT,
    "recovery_until" TIMESTAMP(3),
    "last_seen_at" TIMESTAMP(3),
    "last_cursor" BIGINT NOT NULL DEFAULT 0,
    "bundle_version" TEXT,
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "approved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edge_installation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edge_delegation" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "installation_id" UUID NOT NULL,
    "edge_id" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "resources" JSONB NOT NULL,
    "not_before" TIMESTAMP(3) NOT NULL,
    "not_after" TIMESTAMP(3) NOT NULL,
    "token_hash" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "issued_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "edge_delegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edge_stock_delegation" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "edge_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "assigned" INTEGER NOT NULL DEFAULT 0,
    "consumed" INTEGER NOT NULL DEFAULT 0,
    "returned" INTEGER NOT NULL DEFAULT 0,
    "released" INTEGER NOT NULL DEFAULT 0,
    "release_requested" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edge_stock_delegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edge_stock_delegation_event" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "delegation_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edge_stock_delegation_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edge_folio_delegation" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "edge_id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "lease_id" UUID NOT NULL,
    "range_from" BIGINT NOT NULL,
    "range_to" BIGINT NOT NULL,
    "generation" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edge_folio_delegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edge_sync_receipt" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "edge_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "cursor" BIGINT NOT NULL,
    "op_id" UUID NOT NULL,
    "op_type" TEXT NOT NULL,
    "terminal_id" UUID,
    "inbox_id" UUID,
    "integrity_hash" TEXT NOT NULL,
    "generation" INTEGER NOT NULL,
    "delegation_ref" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "reason_code" TEXT,
    "central_ref" TEXT,
    "local_at" TIMESTAMP(3),
    "envelope" JSONB NOT NULL,
    "ack" JSONB,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edge_sync_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "edge_upstream_ack" (
    "event_id" UUID NOT NULL,
    "cursor" BIGINT NOT NULL,
    "op_id" UUID NOT NULL,
    "state" TEXT NOT NULL,
    "central_ref" TEXT,
    "reason_code" TEXT,
    "ack" JSONB NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edge_upstream_ack_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "edge_applied_stock" (
    "delegation_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "applied_assigned" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "edge_applied_stock_pkey" PRIMARY KEY ("delegation_id")
);

-- CreateTable
CREATE TABLE "edge_stock_release" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "request_id" UUID NOT NULL,
    "delegation_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acked_at" TIMESTAMP(3),

    CONSTRAINT "edge_stock_release_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "edge_installation_edge_id_key" ON "edge_installation"("edge_id");

-- CreateIndex
CREATE INDEX "edge_installation_company_id_outlet_id_idx" ON "edge_installation"("company_id", "outlet_id");

-- CreateIndex
CREATE UNIQUE INDEX "edge_delegation_token_hash_key" ON "edge_delegation"("token_hash");

-- CreateIndex
CREATE INDEX "edge_delegation_edge_id_created_at_idx" ON "edge_delegation"("edge_id", "created_at");

-- CreateIndex
CREATE INDEX "edge_stock_delegation_company_id_outlet_id_product_id_idx" ON "edge_stock_delegation"("company_id", "outlet_id", "product_id");

-- CreateIndex
CREATE INDEX "edge_stock_delegation_edge_id_idx" ON "edge_stock_delegation"("edge_id");

-- CreateIndex
CREATE INDEX "edge_stock_delegation_event_delegation_id_idx" ON "edge_stock_delegation_event"("delegation_id");

-- CreateIndex
CREATE UNIQUE INDEX "edge_stock_delegation_event_company_id_request_id_key" ON "edge_stock_delegation_event"("company_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "edge_folio_delegation_lease_id_key" ON "edge_folio_delegation"("lease_id");

-- CreateIndex
CREATE INDEX "edge_folio_delegation_edge_id_series_id_idx" ON "edge_folio_delegation"("edge_id", "series_id");

-- CreateIndex
CREATE INDEX "edge_sync_receipt_company_id_edge_id_state_idx" ON "edge_sync_receipt"("company_id", "edge_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "edge_sync_receipt_edge_id_event_id_key" ON "edge_sync_receipt"("edge_id", "event_id");

-- CreateIndex
CREATE INDEX "edge_upstream_ack_state_idx" ON "edge_upstream_ack"("state");

-- CreateIndex
CREATE UNIQUE INDEX "edge_stock_release_request_id_key" ON "edge_stock_release"("request_id");


-- Stock held by an Edge can never be negative in any component (consumed/returned/released only grow through events).
ALTER TABLE "edge_stock_delegation" ADD CONSTRAINT "edge_stock_delegation_amounts_chk" CHECK (
  "assigned" >= 0 AND "consumed" >= 0 AND "returned" >= 0 AND "released" >= 0 AND "release_requested" >= 0
  AND "assigned" - "released" - "consumed" + "returned" >= 0);
ALTER TABLE "edge_folio_delegation" ADD CONSTRAINT "edge_folio_delegation_range_chk" CHECK ("range_from" >= 1 AND "range_to" >= "range_from" AND "generation" >= 1);
ALTER TABLE "edge_delegation" ADD CONSTRAINT "edge_delegation_window_chk" CHECK ("not_after" > "not_before" AND "generation" >= 1);
ALTER TABLE "edge_installation" ADD CONSTRAINT "edge_installation_status_chk" CHECK ("status" IN ('PENDING_ENROLLMENT','AWAITING_APPROVAL','ACTIVE','REVOKED'));

-- F03-B wrote refund_authority = 'EDGE' but the F02-E2 constraint only admitted DEVICE/CENTRAL (hidden by schema-diff labs).
ALTER TABLE "pos_order" DROP CONSTRAINT IF EXISTS "pos_order_refund_authority_chk";
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_refund_authority_chk" CHECK ("refund_authority" IS NULL OR "refund_authority" IN ('DEVICE','CENTRAL','EDGE'));

-- Authority evidence and sync state are reachable only through the authenticated server API.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['edge_installation','edge_delegation','edge_stock_delegation','edge_stock_delegation_event','edge_folio_delegation','edge_sync_receipt','edge_upstream_ack','edge_applied_stock','edge_stock_release'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON %I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON %I FROM authenticated', t); END IF;
  END LOOP;
END $$;

COMMIT;
