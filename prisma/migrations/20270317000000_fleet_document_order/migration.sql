-- Order and cover of the photos attached to fleet vehicles and drivers.
ALTER TABLE fleet_vehicle_document ADD COLUMN IF NOT EXISTS sort_order integer NULL;
ALTER TABLE fleet_vehicle_document ADD COLUMN IF NOT EXISTS is_cover boolean NOT NULL DEFAULT false;
ALTER TABLE fleet_driver_document ADD COLUMN IF NOT EXISTS sort_order integer NULL;
