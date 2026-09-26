CREATE TABLE "task_tombstones" (
	"task_id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid,
	"task_number" integer,
	"deleted_by" uuid,
	"deleted_at" timestamp with time zone NOT NULL,
	"purged_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "deletion_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "task_tombstones" ADD CONSTRAINT "task_tombstones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_tombstones" ADD CONSTRAINT "task_tombstones_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_tombstones_project_idx" ON "task_tombstones" USING btree ("project_id","task_number");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX tasks_trash_retention_idx ON tasks(deleted_at) WHERE deleted_at IS NOT NULL;
--> statement-breakpoint
-- The original mutation logger remains responsible for ordinary edits.
ALTER FUNCTION record_task_activity() RENAME TO record_task_edit_activity;
DROP TRIGGER tasks_record_activity ON tasks;
CREATE FUNCTION record_task_lifecycle_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor jsonb := nullif(current_setting('lucidity.task_actor', true), '')::jsonb;
BEGIN
  IF NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN RETURN NEW; END IF;
  INSERT INTO task_events(task_id, actor_id, actor_kind, agent_provider, agent_model, agent_client, type)
    VALUES(NEW.id, (actor->>'userId')::uuid, coalesce(actor->>'kind', 'unknown'),
      actor->>'agentProvider', actor->>'agentModel', actor->>'agentClient',
      CASE WHEN NEW.deleted_at IS NULL THEN 'restored' ELSE 'deleted' END);
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_record_creation AFTER INSERT ON tasks
  FOR EACH ROW EXECUTE FUNCTION record_task_edit_activity();
CREATE TRIGGER tasks_record_edits AFTER UPDATE ON tasks
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION record_task_edit_activity();
CREATE TRIGGER tasks_record_lifecycle AFTER UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION record_task_lifecycle_activity();
--> statement-breakpoint
CREATE FUNCTION guard_trashed_task() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_deleted timestamptz;
BEGIN
  IF TG_OP = 'INSERT' AND EXISTS(SELECT 1 FROM task_tombstones WHERE task_id = NEW.id) THEN
    RAISE EXCEPTION 'Deleted task identity is reserved' USING ERRCODE = '23505';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL AND
      (to_jsonb(OLD) - ARRAY['milestone_id', 'assignee_id', 'capture_revision']) IS DISTINCT FROM
      (to_jsonb(NEW) - ARRAY['milestone_id', 'assignee_id', 'capture_revision']) AND
      current_setting('lucidity.task_lifecycle', true) IS DISTINCT FROM 'restore' THEN
    RAISE EXCEPTION 'Task is in Trash' USING ERRCODE = '55000';
  END IF;
  IF NEW.parent_task_id IS NOT NULL AND NEW.deleted_at IS NULL THEN
    -- Lock the parent to serialize creation/reparenting with subtree deletion.
    SELECT deleted_at INTO parent_deleted FROM tasks WHERE id = NEW.parent_task_id FOR SHARE;
    IF parent_deleted IS NOT NULL THEN
      RAISE EXCEPTION 'Restore the parent task first' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_guard_trash BEFORE INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION guard_trashed_task();
--> statement-breakpoint
CREATE FUNCTION trash_task(root_id uuid, actor_id uuid, batch_id uuid) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE touched uuid[];
BEGIN
  PERFORM 1 FROM tasks WHERE id = root_id FOR UPDATE;
  WITH RECURSIVE subtree AS (
    SELECT id FROM tasks WHERE id = root_id AND deleted_at IS NULL
    UNION
    SELECT t.id FROM tasks t JOIN subtree s ON t.parent_task_id = s.id WHERE t.deleted_at IS NULL
  ), changed AS (
    UPDATE tasks SET deleted_at = clock_timestamp(), deleted_by = actor_id,
      deletion_batch_id = batch_id, active_timer_started_at = NULL
    WHERE id IN (SELECT id FROM subtree) RETURNING id
  ) SELECT array_agg(id) INTO touched FROM changed;
  -- Leased analysis must not later modify or leak a trashed task. Preserve the quota ledger.
  UPDATE capture_jobs SET status = 'deleted', token = NULL, lease_until = NULL,
    suggestions = NULL, previous = NULL, finished_at = now() WHERE task_id = ANY(touched);
  UPDATE focus_sessions SET status = 'ended', ended_at = now(), resumed_at = NULL,
    revision = revision + 1 WHERE task_id = ANY(touched) AND status IN ('running', 'paused');
  RETURN coalesce(touched, ARRAY[]::uuid[]);
END $$;
--> statement-breakpoint
CREATE FUNCTION restore_task(root_id uuid) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE root tasks; row_id uuid; restored uuid[] := ARRAY[]::uuid[];
BEGIN
  SELECT * INTO root FROM tasks WHERE id = root_id FOR UPDATE;
  IF root.id IS NULL OR root.deleted_at IS NULL THEN RETURN restored; END IF;
  IF root.deleted_at <= now() - interval '30 days' THEN
    RAISE EXCEPTION 'The 30-day restore window has expired' USING ERRCODE = '55000';
  END IF;
  IF EXISTS(SELECT 1 FROM tasks WHERE id = root.parent_task_id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Restore the parent task first' USING ERRCODE = '55000';
  END IF;
  PERFORM set_config('lucidity.task_lifecycle', 'restore', true);
  -- Parent first satisfies the parent guard; only this deletion batch is revived.
  FOR row_id IN WITH RECURSIVE subtree AS (
    SELECT id, 0 AS depth, ARRAY[id] AS visited FROM tasks WHERE id = root_id
    UNION ALL
    SELECT t.id, s.depth + 1, s.visited || t.id FROM tasks t JOIN subtree s ON t.parent_task_id = s.id
      WHERE t.deletion_batch_id = root.deletion_batch_id AND NOT t.id = ANY(s.visited)
  ) SELECT id FROM subtree ORDER BY depth LOOP
    UPDATE tasks SET deleted_at = NULL, deleted_by = NULL, deletion_batch_id = NULL,
      updated_at = now() WHERE id = row_id;
    restored := array_append(restored, row_id);
  END LOOP;
  PERFORM set_config('lucidity.task_lifecycle', '', true);
  RETURN restored;
END $$;
--> statement-breakpoint
-- Bounded, repeatable retention job. Database locks make concurrent replicas safe.
CREATE FUNCTION purge_expired_tasks(batch_size integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE expired uuid[]; count_removed integer;
BEGIN
  SELECT array_agg(id) INTO expired FROM (
    SELECT t.id FROM tasks t WHERE t.deleted_at <= now() - interval '30 days'
      -- Purge leaves first; no dangling parent references between bounded batches.
      AND NOT EXISTS(SELECT 1 FROM tasks child WHERE child.parent_task_id = t.id)
    ORDER BY t.deleted_at, t.id LIMIT greatest(1, least(batch_size, 1000)) FOR UPDATE SKIP LOCKED
  ) candidates;
  IF expired IS NULL THEN RETURN 0; END IF;
  INSERT INTO task_tombstones(task_id, project_id, task_number, deleted_by, deleted_at)
    SELECT id, project_id, task_number, deleted_by, deleted_at FROM tasks WHERE id = ANY(expired)
    ON CONFLICT(task_id) DO NOTHING;
  UPDATE focus_sessions SET task_title = NULL WHERE task_id = ANY(expired);
  UPDATE notifications SET summary = 'Deleted task' WHERE target_type = 'task' AND target_id = ANY(expired);
  UPDATE notifications SET summary = 'Deleted request' WHERE target_type = 'request'
    AND target_id IN (SELECT id FROM requests WHERE task_id = ANY(expired));
  DELETE FROM tasks WHERE id = ANY(expired);
  GET DIAGNOSTICS count_removed = ROW_COUNT;
  RETURN count_removed;
END $$;
