-- Keep permission/profile refresh snapshots from overwriting a concurrent content edit.
-- Content writers share the barrier; graph changes exclude them until their projection commits.
CREATE OR REPLACE FUNCTION task_sync_lock_permissions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_ARGV[0] = 'shared' THEN
    PERFORM pg_advisory_xact_lock_shared(721439811123);
  ELSE
    PERFORM pg_advisory_xact_lock(721439811123);
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
DROP TRIGGER task_sync_tasks_lock ON tasks;
CREATE TRIGGER task_sync_tasks_lock BEFORE INSERT OR UPDATE ON tasks
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions('shared');
CREATE TRIGGER task_sync_tasks_graph_lock BEFORE UPDATE OF project_id, parent_task_id, user_id, assignee_id, deleted_at ON tasks
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
--> statement-breakpoint
DROP TRIGGER task_sync_projects_lock ON projects;
CREATE TRIGGER task_sync_projects_lock BEFORE INSERT OR UPDATE ON projects
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions('shared');
CREATE TRIGGER task_sync_projects_graph_lock BEFORE UPDATE OF user_id, organization_id ON projects
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
--> statement-breakpoint
CREATE TRIGGER task_sync_profile_lock BEFORE UPDATE OF name, handle, avatar_url ON users
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
