-- Files linked to records of any module (in addition to the record that owns the file). Additive.
CREATE TABLE runly_content.record_link (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  company_id uuid NOT NULL REFERENCES company(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES file_asset(id) ON DELETE CASCADE,
  source text NOT NULL,
  module_key text,
  record_id text NOT NULL,
  title text NOT NULL,
  subtitle text,
  target text NOT NULL,
  permission text,
  created_by_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, source, record_id)
);
CREATE INDEX content_record_link_record ON runly_content.record_link (company_id, record_id);
