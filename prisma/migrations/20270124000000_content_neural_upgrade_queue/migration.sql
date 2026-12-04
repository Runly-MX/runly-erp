-- Preserve publications, policies, tokens, originals and attempt history.
-- Old leases/checkpoints cannot resume under a different OCR implementation.
UPDATE runly_content.attempt a SET finished_at=now(),error_code='ENGINE_UPGRADE'
FROM runly_content.job j WHERE a.job_id=j.id AND a.finished_at IS NULL
  AND j.state IN ('pending','processing');
DELETE FROM runly_content.candidate_page p USING runly_content.job j
WHERE p.job_id=j.id AND j.state IN ('pending','processing');
UPDATE runly_content.job SET state='pending',generation_attempts=0,pipeline_key=NULL,
  completed_units=0,total_units=NULL,progress=0,lease_hash=NULL,lease_until=NULL,
  worker_id=NULL,error_code=NULL,available_at=now(),updated_at=now()
WHERE state IN ('pending','processing');
-- An existing historical traversal requires an explicit resume after the upgrade.
UPDATE runly_content.backfill SET state='paused',updated_at=now()
WHERE kind='historical' AND state='running';
