-- Additive upgrade. No policy, historical scan or original file is changed.
-- Generated with the migration CLI, ordered after the existing Prisma migrations.
ALTER TABLE runly_content.page ADD COLUMN codes jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(codes)='array' AND jsonb_array_length(codes)<=100);
ALTER TABLE runly_content.job
  ADD COLUMN published_at timestamptz,
  ADD COLUMN published_state text CHECK (published_state IN ('done','partial','empty')),
  ADD COLUMN published_engine jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN generation_attempts integer NOT NULL DEFAULT 0;
UPDATE runly_content.job j SET published_at=coalesce(finished_at,updated_at),published_state=state,
  published_engine=coalesce((SELECT engine FROM runly_content.page p WHERE p.job_id=j.id ORDER BY unit LIMIT 1),'{}')
  WHERE state IN ('done','partial','empty');
UPDATE runly_content.job SET generation_attempts=attempts;

-- Candidate checkpoints are not searchable. The previous published pages remain
-- active until the completion transaction replaces the entire result and index.
CREATE TABLE runly_content.candidate_page (
  job_id uuid NOT NULL REFERENCES runly_content.job(id) ON DELETE CASCADE,
  unit integer NOT NULL,
  source text NOT NULL CHECK (source IN ('digital','ocr')),
  reference text NOT NULL,
  text text NOT NULL,
  normalized text NOT NULL,
  words jsonb NOT NULL DEFAULT '[]',
  codes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(codes)='array' AND jsonb_array_length(codes)<=100),
  confidence real,
  engine jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (job_id,unit)
);
ALTER TABLE runly_content.candidate_page ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON runly_content.candidate_page FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON runly_content.candidate_page FROM %I',role_name);
    END IF;
  END LOOP;
END;
$$;
INSERT INTO runly_content.candidate_page(job_id,unit,source,reference,text,normalized,words,codes,confidence,engine)
  SELECT p.job_id,p.unit,p.source,p.reference,p.text,p.normalized,p.words,p.codes,p.confidence,p.engine
  FROM runly_content.page p JOIN runly_content.job j ON j.id=p.job_id WHERE j.published_at IS NULL;
DELETE FROM runly_content.page p USING runly_content.job j WHERE j.id=p.job_id AND j.published_at IS NULL;
