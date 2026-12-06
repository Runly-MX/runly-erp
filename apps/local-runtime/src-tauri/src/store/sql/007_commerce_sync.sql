-- F02-E: commercial delivery to the instance, recovery exports and sealed reprint notes. Additive only.

-- Last VERIFIED instance acknowledgement of each commercial operation (signature kept as evidence). An ack is only
-- stored after its Ed25519 signature verified against the pinned trust and its content hash matched what was sent.
CREATE TABLE commerce_ack(
  op_id TEXT PRIMARY KEY REFERENCES outbox(op_id), state TEXT NOT NULL, central_ref TEXT, reason_code TEXT, reason TEXT,
  payload_hash TEXT NOT NULL, kid TEXT NOT NULL, sig TEXT NOT NULL, received_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Every recovery package built for a revoked device (one row per authorization; never deleted). The package is already
-- encrypted to the instance's recovery key; a lost reply is retried with the SAME package, never a rebuilt one.
CREATE TABLE commerce_recovery(
  recovery_id TEXT PRIMARY KEY, ops INTEGER NOT NULL, package_hash TEXT NOT NULL, package TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, delivered_at INTEGER
) WITHOUT ROWID;
CREATE TRIGGER commerce_recovery_no_delete BEFORE DELETE ON commerce_recovery BEGIN SELECT RAISE(ABORT, 'RECOVERY_KEPT'); END;

-- Reprint notes (operator name and reason) are sealed like every other local document from now on.
ALTER TABLE print_job ADD COLUMN note_sealed BLOB;
ALTER TABLE print_job ADD COLUMN note_mac TEXT;
