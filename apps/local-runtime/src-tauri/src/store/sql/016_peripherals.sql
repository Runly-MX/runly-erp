-- F04-D: scales, customer displays and label printers join the F04-B device registry (same table, same terminal scoping),
-- and label jobs join the persistent print queue (same states, UNKNOWN rules, supervisor resolution and replaces_job).
-- Widening CHECKs needs SQLite's table rebuild (foreign keys are off during migrations). Nothing here touches commerce.
CREATE TABLE device_v16(
  device_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('PRINTER','DRAWER','SCALE','LABEL_PRINTER','DISPLAY')),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
  transport TEXT CHECK(transport IN ('WINDOWS_GDI','WINDOWS_RAW','TCP','BLUETOOTH_COM','SERIAL','NATIVE_WINDOW')),
  target TEXT, host TEXT, port INTEGER CHECK(port IS NULL OR port BETWEEN 1 AND 65535),
  connect_timeout_ms INTEGER NOT NULL DEFAULT 3000 CHECK(connect_timeout_ms BETWEEN 300 AND 15000),
  write_timeout_ms INTEGER NOT NULL DEFAULT 5000 CHECK(write_timeout_ms BETWEEN 300 AND 30000),
  profile TEXT, columns INTEGER, paper INTEGER, margin_mm INTEGER NOT NULL DEFAULT 0 CHECK(margin_mm BETWEEN 0 AND 10),
  parent_device_id TEXT, drawer_pin INTEGER CHECK(drawer_pin IS NULL OR drawer_pin IN (2,5)), pulse_on_ms INTEGER, pulse_off_ms INTEGER,
  open_on TEXT NOT NULL DEFAULT '', manual_open INTEGER NOT NULL DEFAULT 1, manual_needs_supervisor INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  options TEXT CHECK(options IS NULL OR (json_valid(options) AND length(options) <= 2048)) -- SCALE serial/protocol, LABEL profile, DISPLAY policy; validated in Rust
);
INSERT INTO device_v16(device_id,company_id,terminal_id,kind,name,transport,target,host,port,connect_timeout_ms,write_timeout_ms,profile,columns,paper,margin_mm,parent_device_id,drawer_pin,pulse_on_ms,pulse_off_ms,open_on,manual_open,manual_needs_supervisor,enabled,version,updated_at,updated_by)
  SELECT device_id,company_id,terminal_id,kind,name,transport,target,host,port,connect_timeout_ms,write_timeout_ms,profile,columns,paper,margin_mm,parent_device_id,drawer_pin,pulse_on_ms,pulse_off_ms,open_on,manual_open,manual_needs_supervisor,enabled,version,updated_at,updated_by FROM device;
DROP TABLE device;
ALTER TABLE device_v16 RENAME TO device;
CREATE INDEX device_by_terminal ON device(company_id, terminal_id, kind);

CREATE TABLE print_job_v16(
  job_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  doc_kind TEXT NOT NULL CHECK(doc_kind IN ('SALE','CASH_CLOSE','TEST','REFUND','LABEL')), doc_id TEXT,
  origin TEXT NOT NULL CHECK(origin IN ('AUTO','MANUAL','REPRINT','TEST')), copy INTEGER NOT NULL CHECK(copy IN (0,1)),
  state TEXT NOT NULL CHECK(state IN ('QUEUED','SENDING','SUBMITTED','FAILED','UNKNOWN','CANCELLED','PRINTED_CONFIRMED')),
  printer TEXT, attempts INTEGER NOT NULL DEFAULT 0, spool_job INTEGER, error TEXT, note TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, resolved_by TEXT, note_sealed BLOB, note_mac TEXT,
  adapter TEXT, payload_sha TEXT, payload_bytes INTEGER, device_id TEXT, replaces_job TEXT,
  label_qty INTEGER CHECK(label_qty IS NULL OR label_qty BETWEEN 1 AND 500) -- LABEL only: labels THIS job prints (a resend may ask for fewer)
);
INSERT INTO print_job_v16(job_id,company_id,terminal_id,doc_kind,doc_id,origin,copy,state,printer,attempts,spool_job,error,note,created_by,created_at,updated_at,resolved_by,note_sealed,note_mac,adapter,payload_sha,payload_bytes,device_id,replaces_job)
  SELECT job_id,company_id,terminal_id,doc_kind,doc_id,origin,copy,state,printer,attempts,spool_job,error,note,created_by,created_at,updated_at,resolved_by,note_sealed,note_mac,adapter,payload_sha,payload_bytes,device_id,replaces_job FROM print_job;
DROP TABLE print_job;
ALTER TABLE print_job_v16 RENAME TO print_job;
CREATE UNIQUE INDEX print_job_one_auto ON print_job(doc_id) WHERE origin = 'AUTO';
CREATE INDEX print_job_by_doc ON print_job(company_id, doc_id, created_at);
CREATE INDEX print_job_by_state ON print_job(company_id, terminal_id, state, created_at);
CREATE TRIGGER print_job_no_delete BEFORE DELETE ON print_job BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_KEPT'); END;
CREATE TRIGGER print_job_final BEFORE UPDATE ON print_job WHEN OLD.state IN ('CANCELLED','PRINTED_CONFIRMED') BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_FINAL'); END;
CREATE TRIGGER print_job_fixed BEFORE UPDATE ON print_job
  WHEN NEW.job_id<>OLD.job_id OR NEW.doc_kind<>OLD.doc_kind OR NEW.doc_id IS NOT OLD.doc_id OR NEW.origin<>OLD.origin OR NEW.copy<>OLD.copy OR NEW.created_at<>OLD.created_at OR NEW.label_qty IS NOT OLD.label_qty
  BEGIN SELECT RAISE(ABORT, 'PRINT_JOB_FIXED'); END;

-- A label request: the structured document (closed schema, validated in Rust) frozen at request time. Its bytes are
-- generated from this row at claim time; data never carries printer commands. Immutable and never deleted.
CREATE TABLE label_request(
  request_id TEXT PRIMARY KEY, company_id TEXT NOT NULL, terminal_id TEXT NOT NULL,
  template_id TEXT NOT NULL, language TEXT NOT NULL CHECK(language IN ('ZPL','TSPL')),
  document TEXT NOT NULL CHECK(json_valid(document) AND length(document) <= 65536),
  quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 500), device_id TEXT NOT NULL,
  item_id TEXT, document_sha TEXT NOT NULL, created_by TEXT NOT NULL, approved_by TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX label_request_by_terminal ON label_request(company_id, terminal_id, created_at);
CREATE TRIGGER label_request_immutable BEFORE UPDATE ON label_request BEGIN SELECT RAISE(ABORT, 'LABEL_REQUEST_IMMUTABLE'); END;
CREATE TRIGGER label_request_no_delete BEFORE DELETE ON label_request BEGIN SELECT RAISE(ABORT, 'LABEL_REQUEST_IMMUTABLE'); END;
