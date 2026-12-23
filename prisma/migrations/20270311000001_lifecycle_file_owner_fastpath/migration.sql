-- Fast path in the company lifecycle guard for file_asset rows whose entity_id is a company (spec
-- 2026-12-23-files-trash-design): the owner is already known, so the walk no longer probes every company table for that
-- id. Same owners as before (a company id cannot be another table's uuid id); everything else is the 20270310 function.
-- Before this, every file_asset row write ran that probe twice (OLD and NEW): moving 744 files took about a minute.
CREATE OR REPLACE FUNCTION runly_lifecycle.owners(rel oid, row_data jsonb, visited oid[] DEFAULT '{}')
RETURNS SETOF uuid LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE fk record; parent_data jsonb; predicate text; tomb text; owner_id uuid; candidate record; is_uuid boolean; company_found boolean := false;
BEGIN
  IF rel = ANY(visited) OR cardinality(visited) > 20 THEN RETURN; END IF;
  RETURN QUERY SELECT d.company_id FROM runly_lifecycle.deletion_row d
    JOIN pg_class c ON c.relname=d.table_name AND c.oid=rel WHERE row_data @> d.row_key;
  IF row_data->>'company_id' IS NOT NULL THEN
    RETURN NEXT (row_data->>'company_id')::uuid;
  END IF;
  IF rel = 'public.company'::regclass THEN RETURN NEXT (row_data->>'id')::uuid; RETURN; END IF;
  IF row_data->>'conversation_id' IS NOT NULL AND to_regclass('public.chat_conversations') IS NOT NULL THEN
    RETURN QUERY SELECT d.company_id FROM runly_lifecycle.deletion_row d WHERE d.table_name='chat_conversations' AND d.row_key->>'id'=row_data->>'conversation_id';
    IF row_data->>'conversation_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      FOR parent_data IN EXECUTE 'SELECT to_jsonb(p) FROM public.chat_conversations p WHERE p.id=$1::uuid' USING row_data->>'conversation_id'
      LOOP RETURN QUERY SELECT * FROM runly_lifecycle.owners('public.chat_conversations'::regclass, parent_data, visited || rel); END LOOP;
    END IF;
  END IF;
  IF rel = 'public.file_asset'::regclass AND row_data->>'entity_id' IS NOT NULL THEN
    RETURN QUERY SELECT d.company_id FROM runly_lifecycle.deletion_row d WHERE d.row_key->>'id'=row_data->>'entity_id';
    FOR owner_id IN SELECT id FROM public.company WHERE id::text = row_data->>'entity_id'
      UNION SELECT company_id FROM runly_lifecycle.company_deletion WHERE company_id::text = row_data->>'entity_id'
    LOOP RETURN NEXT owner_id; company_found := true; END LOOP;
    -- entity_id is a company (the usual case): it cannot also be another table's id, so skip the scan of every table.
    IF NOT company_found THEN
    is_uuid := row_data->>'entity_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    FOR candidate IN SELECT c.oid, c.relname, format_type(ia.atttypid, ia.atttypmod) = 'uuid' AS uuid_id
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute ia ON ia.attrelid = c.oid AND ia.attname = 'id' AND NOT ia.attisdropped
      WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped)
    LOOP
      -- A non-uuid entity_id can never equal a uuid id: skip instead of casting (which would raise).
      IF candidate.uuid_id AND NOT is_uuid THEN CONTINUE; END IF;
      FOR parent_data IN EXECUTE format(CASE WHEN candidate.uuid_id THEN 'SELECT to_jsonb(p) FROM public.%I p WHERE p.id = $1::uuid'
          ELSE 'SELECT to_jsonb(p) FROM public.%I p WHERE p.id::text = $1' END, candidate.relname) USING row_data->>'entity_id'
      LOOP RETURN QUERY SELECT * FROM runly_lifecycle.owners(candidate.oid, parent_data, visited || rel); END LOOP;
    END LOOP;
    END IF;
  END IF;
  FOR fk IN
    SELECT c.confrelid, c.conkey, c.confkey FROM pg_constraint c
    JOIN pg_class p ON p.oid = c.confrelid JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE c.conrelid = rel AND c.contype = 'f' AND n.nspname = 'public'
  LOOP
    -- FK columns share the referenced column's type, so the cast cannot fail; a NULL key matches nothing, as before.
    SELECT string_agg(format('p.%I = ($1->>%L)::%s', pa.attname, ca.attname, format_type(pa.atttypid, pa.atttypmod)), ' AND '),
           string_agg(format('d.row_key->>%L = $1->>%L', pa.attname, ca.attname), ' AND ')
      INTO predicate, tomb FROM unnest(fk.conkey, fk.confkey) AS k(child, parent)
      JOIN pg_attribute ca ON ca.attrelid = rel AND ca.attnum = k.child
      JOIN pg_attribute pa ON pa.attrelid = fk.confrelid AND pa.attnum = k.parent;
    RETURN QUERY EXECUTE format('SELECT d.company_id FROM runly_lifecycle.deletion_row d WHERE d.table_name=%L AND %s',
      (SELECT relname FROM pg_class WHERE oid=fk.confrelid), tomb) USING row_data;
    FOR parent_data IN EXECUTE format('SELECT to_jsonb(p) FROM %s p WHERE %s', fk.confrelid::regclass, predicate) USING row_data
    LOOP RETURN QUERY SELECT * FROM runly_lifecycle.owners(fk.confrelid, parent_data, visited || rel); END LOOP;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION runly_lifecycle.owners(oid, jsonb, oid[]) FROM PUBLIC;
