-- Inventory: "Disponibilidad" is no longer edited. Assigned comes from the holder; maintenance becomes a Condición.
-- Items still marked maintenance get the "En mantenimiento" condition (created per company when missing) and
-- their status follows the holder again. Data-only: no table or column changes.
BEGIN;

INSERT INTO "inv_condition" ("id", "company_id", "name", "description", "color", "sort_order", "enabled", "created_at", "updated_at")
SELECT uuidv7(), c."company_id", 'En mantenimiento', 'Creada al migrar la disponibilidad «Mantenimiento».', '#9333ea', 0, true, now(), now()
FROM (SELECT DISTINCT "company_id" FROM "inv_item" WHERE "status" = 'maintenance') c
ON CONFLICT ("company_id", "name") DO NOTHING;

-- A disabled condition with that name is re-enabled so the items show it.
UPDATE "inv_condition" ic SET "enabled" = true, "updated_at" = now()
WHERE ic."name" = 'En mantenimiento' AND ic."enabled" = false
  AND EXISTS (SELECT 1 FROM "inv_item" i WHERE i."company_id" = ic."company_id" AND i."status" = 'maintenance');

INSERT INTO "inv_item_condition" ("item_id", "condition_id")
SELECT i."id", ic."id"
FROM "inv_item" i
JOIN "inv_condition" ic ON ic."company_id" = i."company_id" AND ic."name" = 'En mantenimiento'
WHERE i."status" = 'maintenance'
ON CONFLICT DO NOTHING;

UPDATE "inv_item" SET "status" = CASE WHEN "assigned_to_id" IS NULL THEN 'available' ELSE 'assigned' END
WHERE "status" = 'maintenance';

COMMIT;
