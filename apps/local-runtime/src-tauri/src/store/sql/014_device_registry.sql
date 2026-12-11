-- F04-B: device registry (several printers and a cash drawer per terminal), purpose assignments with an optional manual
-- alternate, and the persistent physical-action ledger. The F04-A single printer (printer_config) keeps working: a job with no
-- device_id goes to it exactly as before. Nothing here touches commerce tables.
CREATE TABLE device(
  device_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('PRINTER','DRAWER')),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
  transport TEXT CHECK(transport IN ('WINDOWS_GDI','WINDOWS_RAW','TCP','BLUETOOTH_COM')),
  target TEXT, host TEXT, port INTEGER CHECK(port IS NULL OR port BETWEEN 1 AND 65535),
  connect_timeout_ms INTEGER NOT NULL DEFAULT 3000 CHECK(connect_timeout_ms BETWEEN 300 AND 15000),
  write_timeout_ms INTEGER NOT NULL DEFAULT 5000 CHECK(write_timeout_ms BETWEEN 300 AND 30000),
  profile TEXT, columns INTEGER, paper INTEGER, margin_mm INTEGER NOT NULL DEFAULT 0 CHECK(margin_mm BETWEEN 0 AND 10),
  parent_device_id TEXT,                       -- DRAWER: the printer it is wired to ('' = the F04-A terminal printer)
  drawer_pin INTEGER CHECK(drawer_pin IS NULL OR drawer_pin IN (2,5)),
  pulse_on_ms INTEGER, pulse_off_ms INTEGER,
  open_on TEXT NOT NULL DEFAULT '',            -- DRAWER: automatic triggers, subset of SALE,REFUND,IN,OUT
  manual_open INTEGER NOT NULL DEFAULT 1, manual_needs_supervisor INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL
);
CREATE INDEX device_by_terminal ON device(company_id, terminal_id, kind);
CREATE TABLE device_role(
  company_id TEXT NOT NULL, terminal_id TEXT NOT NULL, purpose TEXT NOT NULL CHECK(purpose IN ('SALE','REFUND','CASH_CLOSE')),
  device_id TEXT NOT NULL, alternate_device_id TEXT, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  PRIMARY KEY(company_id, terminal_id, purpose)
) WITHOUT ROWID;
ALTER TABLE print_job ADD COLUMN device_id TEXT;
ALTER TABLE print_job ADD COLUMN replaces_job TEXT;

-- Physical actions (today: opening the drawer). AUTO actions are born in the SAME transaction as the confirmed commercial
-- event and are unique per (device, event): a retry, a reprint or a replayed ack can never create a second one. A pulse whose
-- result is unknown is never repeated by the system. DELIVERED = the bytes reached the transport, NOT "the drawer opened".
CREATE TABLE device_action(
  action_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL, device_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('DRAWER_OPEN')), origin TEXT NOT NULL CHECK(origin IN ('AUTO','MANUAL')),
  trigger_kind TEXT, trigger_ref TEXT, reason TEXT, requested_by TEXT NOT NULL, approved_by TEXT,
  state TEXT NOT NULL CHECK(state IN ('QUEUED','SENDING','DELIVERED','FAILED','UNKNOWN','CANCELLED','CONFIRMED')),
  attempts INTEGER NOT NULL DEFAULT 0, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, resolved_by TEXT
);
CREATE UNIQUE INDEX device_action_one_auto ON device_action(device_id, trigger_kind, trigger_ref) WHERE origin='AUTO';
CREATE INDEX device_action_by_state ON device_action(company_id, terminal_id, state, created_at);
CREATE TRIGGER device_action_no_delete BEFORE DELETE ON device_action BEGIN SELECT RAISE(ABORT, 'ACTION_KEPT'); END;
CREATE TRIGGER device_action_final BEFORE UPDATE ON device_action WHEN OLD.state IN ('CANCELLED','CONFIRMED') BEGIN SELECT RAISE(ABORT, 'ACTION_FINAL'); END;
CREATE TRIGGER device_action_fixed BEFORE UPDATE ON device_action
  WHEN NEW.action_id<>OLD.action_id OR NEW.device_id<>OLD.device_id OR NEW.origin<>OLD.origin OR NEW.trigger_kind IS NOT OLD.trigger_kind OR NEW.trigger_ref IS NOT OLD.trigger_ref OR NEW.created_at<>OLD.created_at OR NEW.requested_by<>OLD.requested_by
  BEGIN SELECT RAISE(ABORT, 'ACTION_FIXED'); END;
