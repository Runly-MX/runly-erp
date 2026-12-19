-- Per-site library of saved designs (Atlas "Mis diseños"): independent copies of
-- element or section fragments. Inserting one copies it into a page; nothing links back.
CREATE TABLE website_composition (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL,
  site_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK (kind IN ('element','section')),
  fragment jsonb NOT NULL,
  block_count integer NOT NULL CHECK (block_count BETWEEN 1 AND 300),
  revision integer NOT NULL DEFAULT 1,
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT website_composition_site_fkey FOREIGN KEY (company_id, site_id) REFERENCES website_site (company_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION
);
CREATE INDEX website_composition_site_idx ON website_composition (company_id, site_id, enabled);

ALTER TABLE website_composition ENABLE ROW LEVEL SECURITY;
CREATE POLICY website_backend_only ON website_composition AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
REVOKE ALL ON TABLE website_composition FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON TABLE website_composition FROM %I',r);
    END IF;
  END LOOP;
END $$;
