BEGIN;

-- Only operations applied after this migration receive verified authority metadata.
-- Historical inbox payloads and signatures remain untouched; no authority is invented for them.
CREATE TABLE "pos_commerce_event" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "export_cursor" BIGINT NOT NULL,
  "inbox_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "outlet_id" UUID NOT NULL,
  "origin_edge_id" UUID NOT NULL,
  "origin_kind" TEXT NOT NULL,
  "authority_generation" INTEGER NOT NULL,
  "delegation_ref" TEXT,
  "integrity_hash" TEXT NOT NULL,
  "kid" TEXT NOT NULL,
  "sig" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_commerce_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_commerce_event_inbox_id_fkey" FOREIGN KEY ("inbox_id") REFERENCES "pos_commerce_inbox"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "pos_commerce_event_authority_check" CHECK (
    "authority_generation" > 0 AND "export_cursor" > 0 AND
    (("origin_kind" = 'PERMANENT_EDGE' AND "delegation_ref" IS NULL) OR
     ("origin_kind" = 'DELEGATED_EDGE' AND "delegation_ref" IS NOT NULL))
  )
);
CREATE UNIQUE INDEX "pos_commerce_event_export_cursor_key" ON "pos_commerce_event"("export_cursor");
CREATE UNIQUE INDEX "pos_commerce_event_inbox_id_key" ON "pos_commerce_event"("inbox_id");
CREATE INDEX "pos_commerce_event_scope_cursor_idx"
  ON "pos_commerce_event"("company_id", "outlet_id", "origin_edge_id", "export_cursor");

CREATE FUNCTION edge_commercial_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'EDGE_EVENT_IMMUTABLE';
END $$;
CREATE TRIGGER edge_commercial_event_immutable BEFORE UPDATE OR DELETE ON pos_commerce_event
  FOR EACH ROW EXECUTE FUNCTION edge_commercial_event_immutable();

COMMIT;
