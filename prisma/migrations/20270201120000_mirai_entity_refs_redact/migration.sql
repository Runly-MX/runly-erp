-- Home 3 Block B: MirAI's record cards (metadata.entityRefs of assistant messages) kept a snapshot of each record (name,
-- subtitle, contact data, balance) taken when MirAI answered, and showed it even after the reader lost access. They are now
-- resolved again on every read with the reader's permissions (chat-assistant-refs.js), so the stored copy keeps only the
-- type and id. People's own references in Chat (sender_type 'user') are a shared snapshot by design and are not touched.
-- Idempotent: refs that already hold only type and id are left as they are.
UPDATE "chat_messages" m
SET "metadata" = jsonb_set(m."metadata", '{entityRefs}', (
  SELECT jsonb_agg(jsonb_build_object('entityType', r ->> 'entityType', 'recordId', r ->> 'recordId') ORDER BY ord)
  FROM jsonb_array_elements(m."metadata" -> 'entityRefs') WITH ORDINALITY AS t(r, ord)
))
WHERE m."sender_type" = 'assistant'
  AND jsonb_typeof(m."metadata" -> 'entityRefs') = 'array'
  AND jsonb_array_length(m."metadata" -> 'entityRefs') > 0
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(m."metadata" -> 'entityRefs') r
    WHERE EXISTS (SELECT 1 FROM jsonb_object_keys(r) k WHERE k NOT IN ('entityType', 'recordId'))
  );
