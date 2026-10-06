-- Verified on local PostgreSQL 16 and isolated Neon PostgreSQL 17 staging.
-- See README.md and test/results/neon-permissions-2026-10-06.json for the
-- effective role grants and broader WAL access. Verify any pre-existing role;
-- do not substitute an administrator credential.
-- Run as the database owner after normal Drizzle migrations, on the selected branch.
-- Create the password out of band; this script deliberately contains no password.
-- SELECT grants and this publication limit configured reads, not all WAL access.
-- REPLICATION credentials remain trusted infrastructure; see README.md.
CREATE ROLE lucidity_sync WITH REPLICATION LOGIN;
GRANT USAGE ON SCHEMA public TO lucidity_sync;
GRANT SELECT ON task_sync_projects, task_sync_project_access, task_sync_tasks,
  task_sync_milestones, task_sync_occurrences TO lucidity_sync;
ALTER TABLE task_sync_projects REPLICA IDENTITY FULL;
ALTER TABLE task_sync_project_access REPLICA IDENTITY FULL;
ALTER TABLE task_sync_tasks REPLICA IDENTITY FULL;
ALTER TABLE task_sync_milestones REPLICA IDENTITY FULL;
ALTER TABLE task_sync_occurrences REPLICA IDENTITY FULL;
CREATE PUBLICATION powersync FOR TABLE task_sync_projects, task_sync_project_access,
  task_sync_tasks, task_sync_milestones, task_sync_occurrences;
