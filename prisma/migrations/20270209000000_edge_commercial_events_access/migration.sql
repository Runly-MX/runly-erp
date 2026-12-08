BEGIN;

-- Commercial authority evidence is available only through the authenticated server API.
ALTER TABLE "pos_commerce_event" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "pos_commerce_event" FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "pos_commerce_event" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "pos_commerce_event" FROM authenticated;
  END IF;
END $$;

COMMIT;
