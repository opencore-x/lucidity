-- Ordinary PostgreSQL reference setup, verified by the local acceptance suite.
-- Neon role creation and effective permissions must first pass the deployment
-- gate in README.md; do not run this unchanged or substitute an admin credential.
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
