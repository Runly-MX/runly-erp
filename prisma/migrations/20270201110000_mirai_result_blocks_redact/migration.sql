-- Home 3 C1: MirAI result cards stored records (up to 8 rows or groups, plus counts) in chat_messages.metadata.resultBlocks.
-- Those copies could outlive a permission: a person who lost access kept seeing them. Cards now store only their plan
-- (v2) and are drawn from a fresh run; cards written before keep their title and source and lose every record and count.
-- Idempotent: cards already v2 or already redacted are left as they are.
UPDATE "chat_messages" m
SET "metadata" = jsonb_set(m."metadata", '{resultBlocks}', (
  SELECT jsonb_agg(
    CASE WHEN (b ->> 'v') = '2' OR (b ? 'redacted') THEN b
         ELSE (b - 'rows' - 'groups' - 'total' - 'more' - 'dimension') || '{"redacted": true}'::jsonb END
    ORDER BY ord)
  FROM jsonb_array_elements(m."metadata" -> 'resultBlocks') WITH ORDINALITY AS t(b, ord)
))
WHERE jsonb_typeof(m."metadata" -> 'resultBlocks') = 'array'
  AND jsonb_array_length(m."metadata" -> 'resultBlocks') > 0
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(m."metadata" -> 'resultBlocks') b
    WHERE (b ->> 'v') IS DISTINCT FROM '2' AND NOT (b ? 'redacted')
  );
