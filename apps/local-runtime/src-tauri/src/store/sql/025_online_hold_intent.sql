-- AirFlow closure D: every credit or points hold this register asked the central for is noted BEFORE the request, so a
-- hold whose answer was lost, or whose sale was abandoned or paid another way, is released by the next sync round
-- instead of holding the customer's limit until a person notices it.
CREATE TABLE online_hold_intent(
  attempt_id TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN ('CREDIT','POINTS')), company_id TEXT NOT NULL,
  created_at INTEGER NOT NULL, released_at INTEGER,
  PRIMARY KEY(attempt_id, method)
) WITHOUT ROWID;
