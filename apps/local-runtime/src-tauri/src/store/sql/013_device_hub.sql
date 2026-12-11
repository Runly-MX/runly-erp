-- F04-A: Device Hub. The receipt printer of a terminal gains an adapter (how bytes reach it) and a declared profile
-- (what the model is assumed to support). Defaults keep every existing terminal on the F02-D Windows GDI path, unchanged.
-- A print job records which adapter produced it and a hash/length of the exact bytes sent (never their content).
ALTER TABLE printer_config ADD COLUMN adapter TEXT NOT NULL DEFAULT 'WINDOWS_GDI' CHECK(adapter IN ('WINDOWS_GDI','ESCPOS_RAW'));
ALTER TABLE printer_config ADD COLUMN profile TEXT NOT NULL DEFAULT 'generic-80';
ALTER TABLE printer_config ADD COLUMN alias TEXT;
ALTER TABLE print_job ADD COLUMN adapter TEXT;
ALTER TABLE print_job ADD COLUMN payload_sha TEXT;
ALTER TABLE print_job ADD COLUMN payload_bytes INTEGER;
