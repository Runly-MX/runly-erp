-- POS staff: which HR employees operate registers, and as what. New table only.
CREATE TABLE "pos_staff" (
  "id" UUID NOT NULL DEFAULT uuidv7(),
  "company_id" UUID NOT NULL,
  "employee_id" UUID NOT NULL,
  "person_id" UUID NOT NULL,
  "role" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_by_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_staff_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "pos_staff_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "hr_employee"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "pos_staff_role_check" CHECK ("role" IN ('CASHIER', 'SUPERVISOR'))
);
CREATE UNIQUE INDEX "pos_staff_company_id_employee_id_key" ON "pos_staff"("company_id", "employee_id");
CREATE UNIQUE INDEX "pos_staff_company_id_person_id_key" ON "pos_staff"("company_id", "person_id");

ALTER TABLE "pos_staff" ENABLE ROW LEVEL SECURITY;
CREATE POLICY pos_staff_backend_only ON "pos_staff" AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
REVOKE ALL ON TABLE "pos_staff" FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON TABLE "pos_staff" FROM %I', r); END IF;
  END LOOP;
END $$;
