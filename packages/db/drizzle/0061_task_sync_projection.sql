CREATE TABLE "task_sync_milestones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"audience" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_sync_occurrences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"audience" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_sync_project_access" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"user_access" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_sync_projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"audience" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_sync_tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"audience" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_sync_milestones" ADD CONSTRAINT "task_sync_milestones_id_milestones_id_fk" FOREIGN KEY ("id") REFERENCES "public"."milestones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sync_milestones" ADD CONSTRAINT "task_sync_milestones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sync_occurrences" ADD CONSTRAINT "task_sync_occurrences_id_task_occurrences_id_fk" FOREIGN KEY ("id") REFERENCES "public"."task_occurrences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sync_occurrences" ADD CONSTRAINT "task_sync_occurrences_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sync_project_access" ADD CONSTRAINT "task_sync_project_access_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sync_project_access" ADD CONSTRAINT "task_sync_project_access_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sync_projects" ADD CONSTRAINT "task_sync_projects_id_projects_id_fk" FOREIGN KEY ("id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_sync_tasks" ADD CONSTRAINT "task_sync_tasks_id_tasks_id_fk" FOREIGN KEY ("id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_sync_milestones_project" ON "task_sync_milestones" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "task_sync_occurrences_task" ON "task_sync_occurrences" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_sync_project_access_scope" ON "task_sync_project_access" USING btree ("project_id","user_id");
--> statement-breakpoint
-- These projections serve one bucket per account, not one bucket per task.
-- The audience remains on the service; sync-rules.yaml selects only public task fields.
CREATE FUNCTION task_sync_lock_permissions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Serialize changes to the permission graph, including direct SQL writers.
  -- Content-only task edits do not take this lock or recompute an audience.
  IF TG_OP = 'INSERT' AND TG_TABLE_NAME IN ('tasks', 'projects') THEN
    PERFORM pg_advisory_xact_lock_shared(721439811123);
  ELSE
    PERFORM pg_advisory_xact_lock(721439811123);
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION task_sync_payload(t tasks) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT to_jsonb(t) || jsonb_build_object('assignee', (
    SELECT jsonb_build_object('id', id, 'name', name, 'handle', handle, 'avatarUrl', avatar_url)
    FROM users WHERE id = t.assignee_id
  ))
$$;
--> statement-breakpoint
CREATE FUNCTION task_sync_audience(t tasks) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(u.user_id::text ORDER BY u.user_id), '[]'::jsonb)
  FROM (
    SELECT t.user_id AS user_id, 'owner'::text AS user_access WHERE t.project_id IS NULL
    UNION
    SELECT user_id, user_access FROM task_sync_project_access WHERE project_id = t.project_id
  ) u
  WHERE (t.deleted_at IS NULL OR (t.deleted_at > now() - interval '30 days' AND u.user_access <> 'view'))
    AND NOT EXISTS (
      WITH RECURSIVE ancestors AS (
        SELECT t.id, t.parent_task_id, t.user_id, t.assignee_id
        UNION
        SELECT p.id, p.parent_task_id, p.user_id, p.assignee_id FROM tasks p JOIN ancestors a ON p.id = a.parent_task_id
      )
      SELECT 1 FROM ancestors a JOIN requests r ON r.task_id = a.id
      WHERE r.is_private AND NOT (
        coalesce(a.user_id = u.user_id OR a.assignee_id = u.user_id, false)
        OR EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = r.organization_id
          AND m.user_id = u.user_id AND m.suspended_at IS NULL AND m.role IN ('owner', 'admin'))
      )
    )
$$;
--> statement-breakpoint
CREATE FUNCTION task_sync_refresh_tasks(ids uuid[]) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO task_sync_tasks(id, payload, audience)
    SELECT t.id, task_sync_payload(t), task_sync_audience(t) FROM tasks t WHERE t.id = ANY(ids)
    ON CONFLICT(id) DO UPDATE SET payload = EXCLUDED.payload, audience = EXCLUDED.audience
    WHERE (task_sync_tasks.payload, task_sync_tasks.audience) IS DISTINCT FROM (EXCLUDED.payload, EXCLUDED.audience);
  UPDATE task_sync_occurrences o SET audience = t.audience FROM task_sync_tasks t
    WHERE o.task_id = t.id AND t.id = ANY(ids) AND o.audience IS DISTINCT FROM t.audience;
END $$;
--> statement-breakpoint
CREATE FUNCTION task_sync_refresh_tree(root_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE ids uuid[];
BEGIN
  WITH RECURSIVE tree AS (
    SELECT id FROM tasks WHERE id = root_id
    UNION SELECT t.id FROM tasks t JOIN tree p ON t.parent_task_id = p.id
  ) SELECT array_agg(id) INTO ids FROM tree;
  PERFORM task_sync_refresh_tasks(ids);
END $$;
--> statement-breakpoint
CREATE FUNCTION task_sync_refresh_project(project uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE viewers jsonb; ids uuid[];
BEGIN
  -- resolveProjectAccessLevels and accessibleProjectIds in authz.ts define this policy.
  WITH grants AS (
    SELECT p.user_id, 3 AS rank FROM projects p WHERE p.id = project
    UNION ALL
    SELECT m.user_id, CASE m.access WHEN 'edit' THEN 2 ELSE 1 END FROM project_members m WHERE m.project_id = project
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
CREATE FUNCTION task_sync_task_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM task_sync_refresh_tree(NEW.id);
  ELSIF (NEW.project_id, NEW.parent_task_id, NEW.user_id, NEW.assignee_id, NEW.deleted_at)
      IS DISTINCT FROM (OLD.project_id, OLD.parent_task_id, OLD.user_id, OLD.assignee_id, OLD.deleted_at) THEN
    PERFORM task_sync_refresh_tree(NEW.id);
  ELSE
    UPDATE task_sync_tasks s SET payload = task_sync_payload(t) FROM tasks t WHERE s.id = NEW.id AND t.id = s.id AND s.payload IS DISTINCT FROM task_sync_payload(t);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER task_sync_tasks_lock BEFORE INSERT OR UPDATE OF project_id, parent_task_id, user_id, assignee_id, deleted_at ON tasks
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
CREATE TRIGGER zz_task_sync_tasks AFTER INSERT OR UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION task_sync_task_changed();
--> statement-breakpoint
CREATE FUNCTION task_sync_project_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN PERFORM task_sync_refresh_project(NEW.id);
  ELSIF (NEW.user_id, NEW.organization_id) IS DISTINCT FROM (OLD.user_id, OLD.organization_id) THEN PERFORM task_sync_refresh_project(NEW.id);
  ELSE UPDATE task_sync_projects SET payload = to_jsonb(NEW) WHERE id = NEW.id AND payload IS DISTINCT FROM to_jsonb(NEW);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER task_sync_projects_lock BEFORE INSERT OR UPDATE OF user_id, organization_id ON projects FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
CREATE TRIGGER zz_task_sync_projects AFTER INSERT OR UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION task_sync_project_changed();
--> statement-breakpoint
CREATE FUNCTION task_sync_membership_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE project uuid;
BEGIN
  IF TG_TABLE_NAME = 'project_members' THEN
    IF TG_OP <> 'INSERT' THEN PERFORM task_sync_refresh_project(OLD.project_id); END IF;
    IF TG_OP <> 'DELETE' THEN PERFORM task_sync_refresh_project(NEW.project_id); END IF;
  ELSE
    FOR project IN SELECT id FROM projects WHERE organization_id IN (
      CASE WHEN TG_OP <> 'INSERT' THEN OLD.organization_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.organization_id END
    ) LOOP PERFORM task_sync_refresh_project(project); END LOOP;
    -- A private request can protect descendants outside its organization's projects.
    FOR project IN SELECT task_id FROM requests WHERE is_private AND organization_id IN (
      CASE WHEN TG_OP <> 'INSERT' THEN OLD.organization_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.organization_id END
    ) LOOP PERFORM task_sync_refresh_tree(project); END LOOP;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER task_sync_members_lock BEFORE INSERT OR UPDATE OR DELETE ON project_members FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
CREATE TRIGGER task_sync_members AFTER INSERT OR UPDATE OR DELETE ON project_members FOR EACH ROW EXECUTE FUNCTION task_sync_membership_changed();
CREATE TRIGGER task_sync_org_members_lock BEFORE INSERT OR UPDATE OR DELETE ON organization_members FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
CREATE TRIGGER task_sync_org_members AFTER INSERT OR UPDATE OR DELETE ON organization_members FOR EACH ROW EXECUTE FUNCTION task_sync_membership_changed();
--> statement-breakpoint
CREATE FUNCTION task_sync_request_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM task_sync_refresh_tree(OLD.task_id); END IF;
  IF TG_OP <> 'DELETE' THEN PERFORM task_sync_refresh_tree(NEW.task_id); END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER task_sync_requests_lock BEFORE INSERT OR UPDATE OF is_private, task_id, organization_id OR DELETE ON requests FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions();
CREATE TRIGGER task_sync_requests AFTER INSERT OR UPDATE OF is_private, task_id, organization_id OR DELETE ON requests FOR EACH ROW EXECUTE FUNCTION task_sync_request_changed();
--> statement-breakpoint
CREATE FUNCTION task_sync_support_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'milestones' THEN
    INSERT INTO task_sync_milestones(id, project_id, payload, audience)
      VALUES(NEW.id, NEW.project_id, to_jsonb(NEW), coalesce((SELECT audience FROM task_sync_projects WHERE id = NEW.project_id), '[]'::jsonb))
      ON CONFLICT(id) DO UPDATE SET project_id = EXCLUDED.project_id, payload = EXCLUDED.payload, audience = EXCLUDED.audience;
  ELSE
    INSERT INTO task_sync_occurrences(id, task_id, payload, audience)
      VALUES(NEW.id, NEW.task_id, to_jsonb(NEW), coalesce((SELECT audience FROM task_sync_tasks WHERE id = NEW.task_id), '[]'::jsonb))
      ON CONFLICT(id) DO UPDATE SET task_id = EXCLUDED.task_id, payload = EXCLUDED.payload, audience = EXCLUDED.audience;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER task_sync_milestones AFTER INSERT OR UPDATE ON milestones FOR EACH ROW EXECUTE FUNCTION task_sync_support_changed();
CREATE TRIGGER task_sync_occurrences AFTER INSERT OR UPDATE ON task_occurrences FOR EACH ROW EXECUTE FUNCTION task_sync_support_changed();
--> statement-breakpoint
-- Source rows can predate this migration. Rebuilding remains transactional.
DO $$ DECLARE project uuid; BEGIN
  FOR project IN SELECT id FROM projects LOOP PERFORM task_sync_refresh_project(project); END LOOP;
  PERFORM task_sync_refresh_tasks(ARRAY(SELECT id FROM tasks WHERE project_id IS NULL));
END $$;
INSERT INTO task_sync_milestones(id, project_id, payload, audience)
  SELECT m.id, m.project_id, to_jsonb(m), p.audience FROM milestones m JOIN task_sync_projects p ON p.id = m.project_id;
INSERT INTO task_sync_occurrences(id, task_id, payload, audience)
  SELECT o.id, o.task_id, to_jsonb(o), t.audience FROM task_occurrences o JOIN task_sync_tasks t ON t.id = o.task_id;

--> statement-breakpoint
CREATE FUNCTION task_sync_profile_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE task_sync_tasks s SET payload = task_sync_payload(t) FROM tasks t
    WHERE s.id = t.id AND t.assignee_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER task_sync_profile AFTER UPDATE OF name, handle, avatar_url ON users
  FOR EACH ROW EXECUTE FUNCTION task_sync_profile_changed();
--> statement-breakpoint
CREATE FUNCTION task_sync_expire_trash() RETURNS void LANGUAGE plpgsql AS $$
DECLARE expired uuid[];
BEGIN
  WITH cleared AS (
    UPDATE task_sync_tasks s SET audience = '[]'::jsonb FROM tasks t
      WHERE s.id = t.id AND t.deleted_at <= now() - interval '30 days' AND s.audience <> '[]'::jsonb RETURNING s.id
  ) SELECT array_agg(id) INTO expired FROM cleared;
  UPDATE task_sync_occurrences SET audience = '[]'::jsonb WHERE task_id = ANY(expired);
END $$;
