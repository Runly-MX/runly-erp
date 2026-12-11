-- Inventory locations get an optional GPS point; items without their own point inherit it (additive).
ALTER TABLE "inv_location" ADD COLUMN "latitude" DECIMAL(9,6), ADD COLUMN "longitude" DECIMAL(9,6);
