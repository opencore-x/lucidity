-- A removed organization member kept downloading projects they had created or been
-- added to, because this projection granted projects.user_id and project_members
-- rows without looking at organization membership.
CREATE OR REPLACE FUNCTION task_sync_refresh_project(project uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE viewers jsonb; ids uuid[];
BEGIN
  -- resolveProjectAccessLevels and accessibleProjectIds in authz.ts define this policy.
  WITH grants AS (
    -- Creator rights inside an organization last only while the membership does.
    SELECT p.user_id, 3 AS rank FROM projects p WHERE p.id = project AND (
      p.organization_id IS NULL OR EXISTS (SELECT 1 FROM organization_members c
        WHERE c.organization_id = p.organization_id AND c.user_id = p.user_id AND c.suspended_at IS NULL))
    UNION ALL
    SELECT m.user_id, CASE m.access WHEN 'edit' THEN 2 ELSE 1 END
      FROM project_members m JOIN projects p ON p.id = m.project_id
      WHERE m.project_id = project AND NOT EXISTS (SELECT 1 FROM organization_members c
        WHERE c.organization_id = p.organization_id AND c.user_id = m.user_id AND c.suspended_at IS NOT NULL)
    UNION ALL
    SELECT m.user_id, CASE WHEN m.role IN ('owner', 'admin') THEN 3 ELSE 2 END
      FROM organization_members m JOIN projects p ON p.organization_id = m.organization_id
      WHERE p.id = project AND m.suspended_at IS NULL AND m.role <> 'guest'
  ), levels AS (
    SELECT user_id, CASE max(rank) WHEN 3 THEN 'owner' WHEN 2 THEN 'edit' ELSE 'view' END AS access FROM grants GROUP BY user_id
  ), removed AS (
    DELETE FROM task_sync_project_access a WHERE a.project_id = project AND NOT EXISTS (SELECT 1 FROM levels l WHERE l.user_id = a.user_id)
  )
  INSERT INTO task_sync_project_access(id, project_id, user_id, user_access)
    SELECT project::text || '/' || user_id::text, project, user_id, access FROM levels
    ON CONFLICT(id) DO UPDATE SET user_access = EXCLUDED.user_access
    WHERE task_sync_project_access.user_access IS DISTINCT FROM EXCLUDED.user_access;
  SELECT coalesce(jsonb_agg(user_id::text ORDER BY user_id), '[]'::jsonb) INTO viewers FROM task_sync_project_access WHERE project_id = project;
  INSERT INTO task_sync_projects(id, payload, audience) SELECT p.id, to_jsonb(p), viewers FROM projects p WHERE p.id = project
    ON CONFLICT(id) DO UPDATE SET payload = EXCLUDED.payload, audience = EXCLUDED.audience
    WHERE (task_sync_projects.payload, task_sync_projects.audience) IS DISTINCT FROM (EXCLUDED.payload, EXCLUDED.audience);
  UPDATE task_sync_milestones SET audience = viewers WHERE project_id = project AND audience IS DISTINCT FROM viewers;
  SELECT array_agg(id) INTO ids FROM tasks WHERE project_id = project;
  PERFORM task_sync_refresh_tasks(ids);
END $$;
--> statement-breakpoint
-- Take back what is already granted, behind the barrier the membership triggers use.
DO $$ DECLARE project uuid; BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
  FOR project IN SELECT id FROM projects WHERE organization_id IS NOT NULL LOOP
    PERFORM task_sync_refresh_project(project);
  END LOOP;
END $$;
