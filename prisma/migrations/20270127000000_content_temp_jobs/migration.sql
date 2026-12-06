-- Home 2.2 U4b: temporary Content Intelligence jobs. Additive only (no existing table, column or index is touched).
-- A temporary job reads a file the person attached to the Home. It is NOT a file_asset: it never appears in Archivos or in
-- the permanent search, it belongs to one company, one person and one work session, and it expires. The same worker claims
-- and answers it through the same endpoints (the job id decides which table is meant).

CREATE TABLE runly_content.temp_job (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL REFERENCES company(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL,
  session_id text NOT NULL CHECK (length(session_id) BETWEEN 8 AND 64),
  name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  bucket text NOT NULL,
  -- The stored original: removed as soon as the job ends (or expires) and then NULL.
  object_key text,
  quality text NOT NULL DEFAULT 'balanced',
  state text NOT NULL DEFAULT 'uploading' CHECK (state IN ('uploading','pending','processing','done','partial','empty','failed','cancelled','unsupported')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_hash text,
  lease_until timestamptz,
  worker_id text,
  progress integer NOT NULL DEFAULT 0,
  total_units integer,
  completed_units integer NOT NULL DEFAULT 0,
  error_code text,
  error_detail jsonb,
  media jsonb,
  policy_snapshot jsonb,
  elapsed_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX temp_job_claim ON runly_content.temp_job (state, available_at, created_at);
CREATE INDEX temp_job_owner ON runly_content.temp_job (company_id, owner_id, session_id);
CREATE INDEX temp_job_expiry ON runly_content.temp_job (expires_at);

CREATE TABLE runly_content.temp_page (
  job_id uuid NOT NULL REFERENCES runly_content.temp_job(id) ON DELETE CASCADE,
  unit integer NOT NULL,
  source text NOT NULL CHECK (source IN ('digital','ocr')),
  reference text NOT NULL,
  text text NOT NULL,
  words jsonb NOT NULL DEFAULT '[]',
  codes jsonb NOT NULL DEFAULT '[]',
  confidence real,
  engine jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (job_id, unit)
);

ALTER TABLE runly_content.temp_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE runly_content.temp_page ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON runly_content.temp_job, runly_content.temp_page FROM PUBLIC;
