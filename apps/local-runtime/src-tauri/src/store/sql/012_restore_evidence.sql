-- F03-E checkpoint 0: recovery after an Edge restore without clocks.
-- The grant evidence the issuing Edge signed for each leased range (kept verbatim; the only accepted proof when a
-- restored Edge does not know the range anymore). NULL for ranges granted before F03-E or by a central instance.
ALTER TABLE folio_lease ADD COLUMN grant_evidence TEXT;
-- One row per Edge restore this register handled. boundary_seq = highest journal sequence when the register first
-- learned of the restore (fixed forever); cursor_seq = how far the walk over acknowledged operations went.
CREATE TABLE edge_restore(
  restore_id TEXT PRIMARY KEY, boundary_seq INTEGER NOT NULL, cursor_seq INTEGER NOT NULL DEFAULT 0, requeued INTEGER NOT NULL DEFAULT 0,
  divergent INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
) WITHOUT ROWID;
