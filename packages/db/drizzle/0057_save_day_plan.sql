-- One transaction on both Neon HTTP and local PostgreSQL. The advisory lock also
-- serializes the very first save, when there is no plan row to lock yet.
CREATE FUNCTION save_day_plan(uid uuid, day date, zone text, expected_revision integer,
  mutation uuid, fingerprint text, input_items jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  previous day_plans%ROWTYPE;
  item jsonb;
  links jsonb := '[]'::jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(uid::text || ':' || day::text, 0));
  SELECT * INTO previous FROM day_plans WHERE user_id = uid AND date = day;
  IF previous.mutation_id = mutation THEN
    RETURN CASE WHEN previous.request_hash = fingerprint THEN 'saved' ELSE 'conflict' END;
  END IF;
  IF coalesce(previous.revision, 0) <> expected_revision THEN RETURN 'conflict'; END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(input_items) LOOP
    IF item->>'kind' = 'new' THEN
      -- New tasks are undated Inbox tasks. In particular, these inserts must not
      -- enqueue capture enrichment that could subsequently assign a deadline.
      INSERT INTO tasks(id, user_id, title, status, priority)
      VALUES ((item->>'taskId')::uuid, uid, item->>'title', 'pending', 500);
    END IF;
    links := links || jsonb_build_array(jsonb_build_object('kind', 'task',
      'taskId', item->>'taskId', 'occurrenceId', item->'occurrenceId', 'focus', item->'focus'));
  END LOOP;

  INSERT INTO day_plans(user_id, date, time_zone, revision, mutation_id, request_hash, items)
  VALUES (uid, day, zone, expected_revision + 1, mutation, fingerprint, links)
  ON CONFLICT (user_id, date) DO UPDATE SET time_zone = EXCLUDED.time_zone,
    revision = EXCLUDED.revision, mutation_id = EXCLUDED.mutation_id,
    request_hash = EXCLUDED.request_hash, items = EXCLUDED.items, updated_at = clock_timestamp();
  RETURN 'saved';
EXCEPTION WHEN unique_violation THEN
  -- This block rolls back all new tasks too, even if the collision was the last
  -- item. A caller-supplied id can never adopt an unrelated task.
  RETURN 'id_collision';
END;
$$;
