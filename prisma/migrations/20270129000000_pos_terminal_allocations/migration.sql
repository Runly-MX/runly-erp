-- F02-B: idempotent folio leases and terminal stock quotas (assigned stock is no longer committable to other sales).
ALTER TABLE "pos_folio_lease" ADD COLUMN "request_id" UUID;
CREATE UNIQUE INDEX "pos_folio_lease_request_key" ON "pos_folio_lease"("series_id","request_id") WHERE "request_id" IS NOT NULL;

CREATE TABLE "pos_terminal_stock_quota" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "outlet_id" UUID NOT NULL,
  "terminal_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "variant_id" UUID,
  "assigned" INTEGER NOT NULL DEFAULT 0,
  "consumed" INTEGER NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "expires_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_terminal_stock_quota_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_terminal_stock_quota_amounts_chk" CHECK ("assigned" >= 0 AND "consumed" >= 0 AND "consumed" <= "assigned"),
  CONSTRAINT "pos_terminal_stock_quota_status_chk" CHECK ("status" IN ('ACTIVE','CLOSED')),
  CONSTRAINT "pos_terminal_stock_quota_terminal_id_fkey" FOREIGN KEY ("terminal_id") REFERENCES "pos_terminal"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pos_terminal_stock_quota_active_key" ON "pos_terminal_stock_quota"("terminal_id","product_id",COALESCE("variant_id",'00000000-0000-0000-0000-000000000000'::uuid)) WHERE "status" = 'ACTIVE';
CREATE INDEX "pos_terminal_stock_quota_company_id_outlet_id_product_id_idx" ON "pos_terminal_stock_quota"("company_id","outlet_id","product_id");

CREATE TABLE "pos_terminal_stock_quota_event" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "quota_id" UUID NOT NULL,
  "request_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "delta" INTEGER NOT NULL,
  "actor_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_terminal_stock_quota_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_terminal_stock_quota_event_kind_chk" CHECK ("kind" IN ('ASSIGN','RETURN','CONSUMED','CLOSE')),
  CONSTRAINT "pos_terminal_stock_quota_event_quota_id_fkey" FOREIGN KEY ("quota_id") REFERENCES "pos_terminal_stock_quota"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "pos_terminal_stock_quota_event_company_id_request_id_key" ON "pos_terminal_stock_quota_event"("company_id","request_id");
CREATE INDEX "pos_terminal_stock_quota_event_quota_id_idx" ON "pos_terminal_stock_quota_event"("quota_id");
