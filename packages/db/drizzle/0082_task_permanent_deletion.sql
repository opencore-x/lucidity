-- Both retention and explicit deletion remove the same content. Callers hold the
-- sync permission barrier and select only trashed tasks before invoking this.
CREATE FUNCTION purge_task_content(expired uuid[]) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE count_removed integer;
BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
  IF EXISTS(SELECT 1 FROM tasks WHERE id = ANY(expired) AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Move tasks to Trash before permanently deleting them' USING ERRCODE = '55000';
  END IF;
  INSERT INTO task_tombstones(task_id, project_id, task_number, deleted_by, deleted_at)
    SELECT id, project_id, task_number, deleted_by, deleted_at FROM tasks WHERE id = ANY(expired)
    ON CONFLICT(task_id) DO NOTHING;
  UPDATE capture_jobs SET suggestions = NULL, previous = NULL WHERE task_id = ANY(expired);
  UPDATE focus_sessions SET task_title = NULL WHERE task_id = ANY(expired);
  UPDATE notifications SET summary = 'Deleted task' WHERE target_type = 'task' AND target_id = ANY(expired);
  UPDATE notifications SET summary = 'Deleted request' WHERE target_type = 'request'
    AND target_id IN (SELECT id FROM requests WHERE task_id = ANY(expired));
  DELETE FROM tasks WHERE id = ANY(expired);
  GET DIAGNOSTICS count_removed = ROW_COUNT;
  RETURN count_removed;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION purge_expired_tasks(batch_size integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE expired uuid[];
BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
  SELECT array_agg(id) INTO expired FROM (
    SELECT t.id FROM tasks t WHERE t.deleted_at <= now() - interval '30 days'
      -- Purge leaves first; no dangling parent references between bounded batches.
      AND NOT EXISTS(SELECT 1 FROM tasks child WHERE child.parent_task_id = t.id)
    ORDER BY t.deleted_at, t.id LIMIT greatest(1, least(batch_size, 1000)) FOR UPDATE SKIP LOCKED
  ) candidates;
  IF expired IS NULL THEN RETURN 0; END IF;
  RETURN purge_task_content(expired);
END $$;
