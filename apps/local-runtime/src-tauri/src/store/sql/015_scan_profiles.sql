-- F04-C: scan profiles per terminal and application. A profile describes how a keyboard-emulating reader (or another
-- source) delivers a read: prefix, suffix, lengths, the maximum gap between characters, accepted symbologies and the
-- normalization. It never identifies a physical device: a HID reader that Windows does not tell apart is a capture
-- profile, not a "device". The last test keeps only its shape (length, suffix, timing), never the value read.
CREATE TABLE scan_profile(
  profile_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL, app_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
  source TEXT NOT NULL CHECK(source IN ('KEYBOARD','ANDROID_INTENT','CAMERA','MANUAL')),
  prefix TEXT NOT NULL DEFAULT '' CHECK(length(prefix) <= 8),
  suffix TEXT NOT NULL CHECK(suffix IN ('ENTER','TAB','NONE')),
  min_length INTEGER NOT NULL CHECK(min_length BETWEEN 1 AND 256),
  max_length INTEGER NOT NULL CHECK(max_length BETWEEN 1 AND 256 AND max_length >= min_length),
  max_gap_ms INTEGER NOT NULL CHECK(max_gap_ms BETWEEN 5 AND 200),
  symbologies TEXT NOT NULL DEFAULT '[]', normalize TEXT NOT NULL DEFAULT '{"trim":true}',
  auto_confirm INTEGER NOT NULL DEFAULT 1, sound INTEGER NOT NULL DEFAULT 1, visual INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  last_test_at INTEGER, last_test_length INTEGER, last_test_suffix TEXT, last_test_gap_ms INTEGER, last_test_count INTEGER
);
CREATE INDEX scan_profile_by_terminal ON scan_profile(company_id, terminal_id, app_id, enabled);
