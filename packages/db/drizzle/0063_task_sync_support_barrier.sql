-- Support rows read their parent's audience. Take the barrier before source-row
-- locks so a waiting write cannot restore an audience that was just revoked.
CREATE TRIGGER task_sync_milestones_lock BEFORE INSERT OR UPDATE ON milestones
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions('shared');
CREATE TRIGGER task_sync_occurrences_lock BEFORE INSERT OR UPDATE ON task_occurrences
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions('shared');
--> statement-breakpoint
-- Deletes can cascade into membership/request triggers that need exclusivity.
CREATE TRIGGER task_sync_tasks_delete_lock BEFORE DELETE ON tasks
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
CREATE TRIGGER task_sync_projects_delete_lock BEFORE DELETE ON projects
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION task_sync_expire_trash() RETURNS void LANGUAGE plpgsql AS $$
DECLARE expired uuid[];
BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
  WITH cleared AS (
    UPDATE task_sync_tasks s SET audience = '[]'::jsonb FROM tasks t
      WHERE s.id = t.id AND t.deleted_at <= now() - interval '30 days' AND s.audience <> '[]'::jsonb RETURNING s.id
  ) SELECT array_agg(id) INTO expired FROM cleared;
  UPDATE task_sync_occurrences SET audience = '[]'::jsonb WHERE task_id = ANY(expired);
END $$;
