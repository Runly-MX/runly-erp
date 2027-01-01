-- Fleet logbook: odometer replacement, tank capacity and the Ledger movement of a fuel load.
ALTER TABLE fleet_log_entry ADD COLUMN new_odometer_km integer;
ALTER TABLE fleet_log_entry ADD COLUMN ledger_transaction_id uuid;
ALTER TABLE fleet_log_entry DROP CONSTRAINT fleet_log_entry_kind_check;
ALTER TABLE fleet_log_entry ADD CONSTRAINT fleet_log_entry_kind_check CHECK (kind IN ('fuel', 'trip', 'reading', 'replacement'));
-- A replacement is the last reading of the old odometer plus where the new one starts.
ALTER TABLE fleet_log_entry ADD CONSTRAINT fleet_log_entry_replacement CHECK ((kind = 'replacement') = (new_odometer_km IS NOT NULL) AND new_odometer_km >= 0);
CREATE INDEX fleet_log_entry_replacement_idx ON fleet_log_entry (vehicle_id, occurred_at) WHERE kind = 'replacement' AND enabled;

ALTER TABLE fleet_vehicle ADD COLUMN tank_capacity_liters numeric(7,2) CHECK (tank_capacity_liters > 0);
