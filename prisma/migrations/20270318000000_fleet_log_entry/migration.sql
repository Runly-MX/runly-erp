-- Fleet logbook: fuel loads, trips and odometer readings of a vehicle.
CREATE TABLE fleet_log_entry (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  vehicle_id uuid NOT NULL,
  driver_id uuid,
  kind text NOT NULL CHECK (kind IN ('fuel', 'trip', 'reading')),
  occurred_at timestamptz NOT NULL,
  odometer_km integer NOT NULL CHECK (odometer_km >= 0),
  ended_at timestamptz,
  end_odometer_km integer,
  destination text,
  liters numeric(10,3) CHECK (liters > 0),
  full_tank boolean NOT NULL DEFAULT true,
  missed_previous boolean NOT NULL DEFAULT false,
  total_cost numeric(12,2) CHECK (total_cost >= 0),
  station text,
  receipt_file_asset_id uuid,
  notes text,
  created_by_profile_id uuid,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fleet_log_entry_trip_end CHECK ((ended_at IS NULL) = (end_odometer_km IS NULL)),
  CONSTRAINT fleet_log_entry_trip_order CHECK (ended_at IS NULL OR (ended_at >= occurred_at AND end_odometer_km >= odometer_km)),
  CONSTRAINT fleet_log_entry_trip_driver CHECK (kind <> 'trip' OR driver_id IS NOT NULL),
  CONSTRAINT fleet_log_entry_fuel_liters CHECK (kind <> 'fuel' OR liters IS NOT NULL)
);
CREATE INDEX fleet_log_entry_company_occurred_idx ON fleet_log_entry (company_id, occurred_at DESC);
CREATE INDEX fleet_log_entry_vehicle_occurred_idx ON fleet_log_entry (vehicle_id, occurred_at DESC);
-- A vehicle can only be out once at a time.
CREATE UNIQUE INDEX fleet_log_entry_open_trip_key ON fleet_log_entry (vehicle_id) WHERE kind = 'trip' AND ended_at IS NULL AND enabled;
