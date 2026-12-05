-- F01-C: provisioned local app installations. Public keys only; private keys never leave the device.
CREATE TABLE "offline_device" (
    "id" UUID NOT NULL DEFAULT uuidv7(),
    "company_id" UUID NOT NULL,
    "app_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "provision_request_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "grant_serial" INTEGER NOT NULL DEFAULT 0,
    "policy" JSONB NOT NULL,
    "users" JSONB NOT NULL,
    "capabilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "branch_id" UUID,
    "terminal_id" UUID,
    "created_by" UUID NOT NULL,
    "last_renewed_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "revoked_by" UUID,
    "revoke_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "offline_device_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "offline_device_public_key_key" ON "offline_device"("public_key");
CREATE UNIQUE INDEX "offline_device_company_id_provision_request_id_key" ON "offline_device"("company_id", "provision_request_id");
CREATE INDEX "offline_device_company_id_status_idx" ON "offline_device"("company_id", "status");
