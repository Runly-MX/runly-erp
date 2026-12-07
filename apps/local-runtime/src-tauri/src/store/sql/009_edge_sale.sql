-- F03-B2: a sale made under a Runly Edge is only an INTENT until the Edge's verified ack says APPLIED. When the Edge
-- refuses it (INSUFFICIENT_STOCK, PRICE_CHANGED, ...) nothing it would have done exists on the Edge, so the local copy
-- is voided: the sale row, its folio, its journal row and its (immutable) cash movement stay as evidence, but the sale
-- no longer counts in the drawer, the close summary or the history totals. Append-only; never edited or deleted.
CREATE TABLE sale_void(
  sale_id TEXT PRIMARY KEY REFERENCES sale(sale_id), company_id TEXT NOT NULL, op_id TEXT NOT NULL UNIQUE, code TEXT NOT NULL, reason TEXT, created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TRIGGER sale_void_no_update BEFORE UPDATE ON sale_void BEGIN SELECT RAISE(ABORT, 'VOID_IMMUTABLE'); END;
CREATE TRIGGER sale_void_no_delete BEFORE DELETE ON sale_void BEGIN SELECT RAISE(ABORT, 'VOID_IMMUTABLE'); END;
