CREATE TABLE "capture_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid,
	"original_task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"version" varchar(40) NOT NULL,
	"task_revision" integer NOT NULL,
	"status" varchar(24) DEFAULT 'pending' NOT NULL,
	"token" uuid,
	"lease_until" timestamp with time zone,
	"charged" boolean DEFAULT false NOT NULL,
	"reserved_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"suggestions" jsonb,
	"previous" jsonb,
	"applied_revision" integer,
	"reason" varchar(64),
	"metrics" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feature_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"organization_id" uuid,
	"feature" varchar(64) NOT NULL,
	"source" varchar(32) NOT NULL,
	"monthly_limit" integer NOT NULL,
	"member_limit" integer,
	"granted_by" uuid,
	"reason" varchar(500) NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_grants_subject" CHECK (("feature_grants"."user_id" is null) <> ("feature_grants"."organization_id" is null)),
	CONSTRAINT "feature_grants_limits" CHECK ("feature_grants"."monthly_limit" > 0 and ("feature_grants"."member_limit" is null or "feature_grants"."member_limit" > 0)),
	CONSTRAINT "feature_grants_source" CHECK ("feature_grants"."source" in ('subscription', 'complimentary', 'sponsored')),
	CONSTRAINT "feature_grants_dates" CHECK ("feature_grants"."ends_at" is null or "feature_grants"."ends_at" > "feature_grants"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "due_date_precision" varchar(8);--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "due_time_zone" varchar(100);--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "capture_context" jsonb;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "capture_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "capture_jobs" ADD CONSTRAINT "capture_jobs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_jobs" ADD CONSTRAINT "capture_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capture_jobs" ADD CONSTRAINT "capture_jobs_grant_id_feature_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."feature_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_grants" ADD CONSTRAINT "feature_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_grants" ADD CONSTRAINT "feature_grants_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_grants" ADD CONSTRAINT "feature_grants_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "capture_jobs_task_version" ON "capture_jobs" USING btree ("original_task_id","version");--> statement-breakpoint
CREATE INDEX "capture_jobs_pending" ON "capture_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "capture_jobs_allowance" ON "capture_jobs" USING btree ("grant_id","reserved_at") WHERE "capture_jobs"."charged";--> statement-breakpoint
CREATE INDEX "capture_jobs_user" ON "capture_jobs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "feature_grants_user_active" ON "feature_grants" USING btree ("user_id","feature") WHERE "feature_grants"."revoked_at" is null and "feature_grants"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "feature_grants_org_active" ON "feature_grants" USING btree ("organization_id","feature") WHERE "feature_grants"."revoked_at" is null and "feature_grants"."organization_id" is not null;
--> statement-breakpoint
-- The outbox is written in the task's transaction, including quick capture's
-- receipt CTE and other task producers. No scans/backfills of historical tasks.
CREATE FUNCTION capture_grant_matches(gid uuid, uid uuid, pid uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM feature_grants g
    WHERE g.id = gid AND g.feature = 'smart_capture' AND g.revoked_at IS NULL
      AND g.starts_at <= now() AND (g.ends_at IS NULL OR g.ends_at > now())
      AND (g.user_id = uid OR (
        g.organization_id = (SELECT organization_id FROM projects WHERE id = pid)
        AND EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = g.organization_id
          AND m.user_id = uid AND m.suspended_at IS NULL)
      ))
  )
$$;
--> statement-breakpoint
CREATE FUNCTION capture_task_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.capture_context := OLD.capture_context;
  NEW.capture_revision := OLD.capture_revision;
  IF ROW(NEW.title, NEW.description, NEW.project_id, NEW.due_date, NEW.due_date_precision,
    NEW.due_time_zone, NEW.status, NEW.assignee_id, NEW.parent_task_id, NEW.milestone_id,
    NEW.recurring_frequency, NEW.reminder_at) IS DISTINCT FROM
    ROW(OLD.title, OLD.description, OLD.project_id, OLD.due_date, OLD.due_date_precision,
    OLD.due_time_zone, OLD.status, OLD.assignee_id, OLD.parent_task_id, OLD.milestone_id,
    OLD.recurring_frequency, OLD.reminder_at) THEN
    NEW.capture_revision := OLD.capture_revision + 1;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER capture_task_revision BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION capture_task_revision();
--> statement-breakpoint
CREATE FUNCTION enqueue_task_capture() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE gid uuid;
BEGIN
  IF NEW.parent_task_id IS NOT NULL OR NEW.status = 'completed' THEN RETURN NEW; END IF;
  SELECT g.id INTO gid FROM feature_grants g
    WHERE (g.user_id = NEW.user_id OR g.organization_id = (SELECT organization_id FROM projects WHERE id = NEW.project_id))
      AND capture_grant_matches(g.id, NEW.user_id, NEW.project_id)
    -- An organization allowance funds its own work first. Never silently spill
    -- an exhausted company allowance into someone's personal allowance.
    ORDER BY (g.organization_id IS NOT NULL) DESC, g.created_at, g.id LIMIT 1;
  IF gid IS NOT NULL THEN
    INSERT INTO capture_jobs (id, task_id, original_task_id, user_id, grant_id, version, task_revision)
      VALUES (gen_random_uuid(), NEW.id, NEW.id, NEW.user_id, gid, 'jev-capture-v1', NEW.capture_revision)
      ON CONFLICT (original_task_id, version) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER enqueue_task_capture AFTER INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION enqueue_task_capture();
--> statement-breakpoint
CREATE FUNCTION erase_deleted_capture() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE capture_jobs SET suggestions = NULL, previous = NULL, status = 'deleted', token = NULL
    WHERE original_task_id = OLD.id;
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER erase_deleted_capture AFTER DELETE ON tasks FOR EACH ROW EXECUTE FUNCTION erase_deleted_capture();
--> statement-breakpoint
-- One shared reservation, protected by a grant lock, covers both pool and member
-- limits. A restarted worker never repeats an indeterminate provider request.
CREATE FUNCTION claim_task_capture(daily_limit integer) RETURNS SETOF capture_jobs LANGUAGE plpgsql AS $$
DECLARE j capture_jobs; g feature_grants; t tasks; period_start timestamptz;
BEGIN
  IF daily_limit < 1 THEN RETURN; END IF;
  UPDATE capture_jobs SET status = 'failed', reason = 'interrupted', finished_at = now(), token = NULL
    WHERE status = 'processing' AND lease_until < now();
  SELECT * INTO j FROM capture_jobs WHERE status = 'pending' ORDER BY created_at, id
    LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO g FROM feature_grants WHERE id = j.grant_id FOR UPDATE;
  SELECT * INTO t FROM tasks WHERE id = j.task_id;
  IF t.id IS NULL OR t.capture_revision <> j.task_revision OR t.status = 'completed'
    OR NOT capture_grant_matches(j.grant_id, j.user_id, t.project_id) THEN
    RETURN QUERY UPDATE capture_jobs SET status = 'skipped', reason = 'ineligible_or_changed', finished_at = now()
      WHERE id = j.id RETURNING *;
    RETURN;
  END IF;
  period_start := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  IF (SELECT count(*) FROM capture_jobs WHERE grant_id = g.id AND charged AND reserved_at >= period_start) >= g.monthly_limit
    OR (g.member_limit IS NOT NULL AND (SELECT count(*) FROM capture_jobs
      WHERE grant_id = g.id AND user_id = j.user_id AND charged AND reserved_at >= period_start) >= g.member_limit) THEN
    RETURN QUERY UPDATE capture_jobs SET status = 'skipped', reason = 'quota_exhausted', finished_at = now()
      WHERE id = j.id RETURNING *;
    RETURN;
  END IF;
  -- A service-wide daily request fuse also covers refunded/failed calls.
  PERFORM pg_advisory_xact_lock(55457);
  IF (SELECT count(*) FROM capture_jobs WHERE reserved_at >=
    (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')) >= daily_limit THEN
    RETURN QUERY UPDATE capture_jobs SET status = 'skipped', reason = 'service_limit', finished_at = now()
      WHERE id = j.id RETURNING *;
    RETURN;
  END IF;
  RETURN QUERY UPDATE capture_jobs SET status = 'processing', charged = true, reserved_at = now(),
    token = gen_random_uuid(), lease_until = now() + interval '60 seconds'
    WHERE id = j.id RETURNING *;
END $$;
--> statement-breakpoint
-- Review and undo are atomic with task changes, work over Neon HTTP as well as
-- local Postgres, and use the database revision rather than a client timestamp.
CREATE FUNCTION review_task_capture(uid uuid, tid uuid, action text, writable_projects uuid[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE j capture_jobs; t tasks; destination uuid; number integer; next_revision integer; old_key text;
BEGIN
  SELECT * INTO j FROM capture_jobs WHERE task_id = tid AND user_id = uid AND version = 'jev-capture-v1' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Capture not found' USING ERRCODE = 'P0457'; END IF;
  SELECT * INTO t FROM tasks WHERE id = tid AND user_id = uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0457'; END IF;
  IF action = 'dismiss' AND j.status IN ('ready', 'applied', 'stale', 'failed', 'skipped') THEN
    UPDATE capture_jobs SET status = 'dismissed' WHERE id = j.id;
    RETURN;
  END IF;
  IF action = 'apply' THEN
    IF j.status <> 'ready' OR t.capture_revision <> j.task_revision
      OR EXISTS (SELECT 1 FROM tasks WHERE parent_task_id = tid) THEN
      RAISE EXCEPTION 'Task changed; edit its fields directly' USING ERRCODE = 'P0457';
    END IF;
    IF j.suggestions->'project' IS NULL AND j.suggestions->'date' IS NULL THEN
      RAISE EXCEPTION 'No field changes to apply' USING ERRCODE = 'P0457';
    END IF;
    IF j.suggestions->'project' IS NOT NULL THEN
      destination := (j.suggestions->'project'->>'id')::uuid;
      IF t.project_id IS NOT NULL OR NOT (destination = ANY(writable_projects)) THEN
        RAISE EXCEPTION 'Project changed or unavailable' USING ERRCODE = 'P0457';
      END IF;
      UPDATE projects SET next_task_number = next_task_number + 1 WHERE id = destination AND NOT is_archived
        RETURNING next_task_number - 1 INTO number;
      IF NOT FOUND THEN RAISE EXCEPTION 'Project unavailable' USING ERRCODE = 'P0457'; END IF;
    END IF;
    IF j.suggestions->'date' IS NOT NULL AND t.due_date IS NOT NULL THEN
      RAISE EXCEPTION 'Date already selected' USING ERRCODE = 'P0457';
    END IF;
    UPDATE tasks SET
      project_id = coalesce(destination, project_id), task_number = coalesce(number, task_number),
      due_date = CASE WHEN j.suggestions->'date' IS NOT NULL THEN ((j.suggestions->'date'->>'dueDate')::timestamptz AT TIME ZONE 'UTC') ELSE due_date END,
      due_date_precision = coalesce(j.suggestions->'date'->>'precision', due_date_precision),
      due_time_zone = coalesce(j.suggestions->'date'->>'timeZone', due_time_zone), updated_at = now()
      WHERE id = tid RETURNING capture_revision INTO next_revision;
    UPDATE capture_jobs SET status = 'applied', applied_revision = next_revision,
      previous = jsonb_build_object('projectId', t.project_id, 'taskNumber', t.task_number,
        'dueDate', t.due_date, 'dueDatePrecision', t.due_date_precision, 'dueTimeZone', t.due_time_zone)
      WHERE id = j.id;
  ELSIF action = 'undo' THEN
    IF j.status <> 'applied' OR j.previous IS NULL OR t.capture_revision <> j.applied_revision
      OR EXISTS (SELECT 1 FROM tasks WHERE parent_task_id = tid) THEN
      RAISE EXCEPTION 'Task changed; cannot undo this suggestion' USING ERRCODE = 'P0457';
    END IF;
    IF j.suggestions->'project' IS NOT NULL THEN
      SELECT CASE WHEN key IS NULL THEN '#' || t.task_number ELSE key || '-' || t.task_number END
        INTO old_key FROM projects WHERE id = t.project_id;
    END IF;
    UPDATE tasks SET project_id = (j.previous->>'projectId')::uuid,
      task_number = (j.previous->>'taskNumber')::integer,
      due_date = (j.previous->>'dueDate')::timestamp,
      due_date_precision = j.previous->>'dueDatePrecision', due_time_zone = j.previous->>'dueTimeZone',
      previous_identifiers = CASE WHEN old_key IS NOT NULL THEN previous_identifiers || to_jsonb(old_key) ELSE previous_identifiers END,
      updated_at = now() WHERE id = tid;
    UPDATE capture_jobs SET status = 'undone' WHERE id = j.id;
  ELSE
    RAISE EXCEPTION 'Suggestion is no longer available' USING ERRCODE = 'P0457';
  END IF;
END $$;
