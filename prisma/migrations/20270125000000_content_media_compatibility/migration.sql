-- Media compatibility (runly-media-1). Additive and idempotent: no publication, original, relation or permission changes.
-- error_detail: structured cause behind the historical error_code (FORMAT_DISABLED, DECODER_UNAVAILABLE, CORRUPT, ...).
-- media: detected format and normalization facts of the last processing. recovered_from: previous state of a job that a
-- recovery traversal requeued (lets the admin measure that traversal without touching other jobs).
ALTER TABLE runly_content.job ADD COLUMN IF NOT EXISTS error_detail jsonb,
  ADD COLUMN IF NOT EXISTS media jsonb,
  ADD COLUMN IF NOT EXISTS recovered_from text;
ALTER TABLE runly_content.backfill ADD COLUMN IF NOT EXISTS started_at timestamptz;
CREATE INDEX IF NOT EXISTS content_job_recoverable ON runly_content.job (company_id, file_id) WHERE state IN ('unsupported','failed');
CREATE INDEX IF NOT EXISTS content_job_recovered ON runly_content.job (company_id, updated_at) WHERE recovered_from IS NOT NULL;

-- A bounded WebP display copy of originals browsers cannot render (HEIC/HEIF/TIFF). Same lifecycle as searchable PDFs.
ALTER TABLE runly_content.derivative DROP CONSTRAINT IF EXISTS derivative_kind_check;
ALTER TABLE runly_content.derivative ADD CONSTRAINT derivative_kind_check CHECK (kind IN ('searchable-pdf','display-image'));

-- Automatic admission now includes AVIF/BMP/GIF and HEIF sequences, and photos stored as application/octet-stream (or
-- without a type) whose name is an image: the worker identifies the real format from the bytes.
CREATE OR REPLACE FUNCTION runly_content.enqueue_file() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE g jsonb; c jsonb; pending_count integer; company_count integer; is_image boolean; generic_image boolean;
BEGIN
  IF NOT NEW.enabled OR NEW.entity_id IS NULL THEN RETURN NEW; END IF;
  SELECT config INTO g FROM runly_content.policy WHERE scope='instance';
  SELECT config INTO c FROM runly_content.policy WHERE scope=NEW.entity_id::text;
  generic_image := coalesce(NEW.mime_type,'') IN ('','application/octet-stream','binary/octet-stream')
    AND lower(coalesce(NEW.original_name,'')) ~ '\.(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif)$';
  IF coalesce(g->>'profile','OFF')='OFF' OR coalesce(c->>'profile','OFF')='OFF'
    OR coalesce((g->>'paused')::boolean,false) OR coalesce((c->>'paused')::boolean,false)
    OR NOT coalesce((g->>'automaticProcessing')::boolean,true) OR NOT coalesce((c->>'automaticProcessing')::boolean,true)
    OR NEW.size_bytes>least(coalesce((g->>'maxFileBytes')::int,10485760),coalesce((c->>'maxFileBytes')::int,10485760))
    OR NOT (generic_image OR NEW.mime_type ~ '^(image/(jpeg|pjpeg|png|webp|tiff|heic|heif|heic-sequence|heif-sequence|avif|bmp|x-ms-bmp|gif|svg\+xml)|application/(pdf|json|xml|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation))|text/[a-z.+-]+)$')
    OR (jsonb_array_length(coalesce(g->'allowedMimeTypes','[]'))>0 AND NOT (g->'allowedMimeTypes' ? NEW.mime_type))
    OR (jsonb_array_length(coalesce(c->'allowedMimeTypes','[]'))>0 AND NOT (c->'allowedMimeTypes' ? NEW.mime_type))
    OR NOT EXISTS(SELECT 1 FROM runly_content.worker WHERE heartbeat_at>now()-interval '90 seconds'
      AND capabilities->>'governor' IN ('ready','paused') AND coalesce((capabilities->>'protocol')::int,1)>=2)
    THEN RETURN NEW; END IF;
  is_image := generic_image OR (NEW.mime_type LIKE 'image/%' AND NEW.mime_type<>'image/svg+xml');
  IF is_image AND (g->>'profile'='LIGHT' OR c->>'profile'='LIGHT'
    OR NOT coalesce((g->>'autoOcr')::boolean,true) OR NOT coalesce((c->>'autoOcr')::boolean,true)
    OR NOT coalesce((g->>'imageOcr')::boolean,true) OR NOT coalesce((c->>'imageOcr')::boolean,true)) THEN RETURN NEW; END IF;
  IF NOT is_image AND NOT coalesce((g->>'digitalExtraction')::boolean,true) OR NOT is_image AND NOT coalesce((c->>'digitalExtraction')::boolean,true) THEN
    IF NEW.mime_type<>'application/pdf' OR g->>'profile'='LIGHT' OR c->>'profile'='LIGHT'
      OR NOT coalesce((g->>'autoOcr')::boolean,true) OR NOT coalesce((c->>'autoOcr')::boolean,true)
      OR NOT coalesce((g->>'pdfOcr')::boolean,true) OR NOT coalesce((c->>'pdfOcr')::boolean,true) THEN RETURN NEW; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(71620381);
  SELECT coalesce(sum(jobs),0),coalesce(sum(jobs) FILTER(WHERE company_id=NEW.entity_id),0)
    INTO pending_count,company_count FROM runly_content.totals WHERE state IN ('pending','processing');
  IF pending_count>=4000 OR company_count>=least(coalesce((g->>'maxPending')::int,100),coalesce((c->>'maxPending')::int,100)) THEN RETURN NEW; END IF;
  INSERT INTO runly_content.job(company_id,file_id,revision,object_key,quality,priority)
    VALUES(NEW.entity_id,NEW.id,NEW.content_revision,NEW.object_key,coalesce(c->>'quality','balanced'),10) ON CONFLICT(file_id,revision) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION runly_content.enqueue_file() FROM PUBLIC;
