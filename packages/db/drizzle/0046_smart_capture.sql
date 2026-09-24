CREATE TABLE "capture_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid,
	"original_task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"version" varchar(40) NOT NULL,
	"task_revision" integer NOT NULL,
	"status" varchar(24) DEFAULT 'pending' NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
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
CREATE TABLE capture_attempts (
  id uuid PRIMARY KEY NOT NULL,
  job_id uuid,
  reserved_at timestamptz DEFAULT now() NOT NULL,
  started_at timestamptz,
  CONSTRAINT capture_attempts_job_id_capture_jobs_id_fk FOREIGN KEY (job_id) REFERENCES capture_jobs(id) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX capture_attempts_reserved ON capture_attempts(reserved_at);
--> statement-breakpoint
CREATE TABLE capture_service_state (
  id varchar(32) PRIMARY KEY NOT NULL,
  paused_until timestamptz,
  failures integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
INSERT INTO capture_service_state(id) VALUES ('jev');
--> statement-breakpoint
-- The outbox is written in the task's transaction, including quick capture's
-- receipt CTE and other task producers. No scans/backfills of historical tasks.
CREATE FUNCTION capture_grant_matches(gid uuid, uid uuid, pid uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM feature_grants g
    WHERE g.id = gid AND g.feature = 'smart_capture' AND g.revoked_at IS NULL
      AND g.starts_at <= now() AND (g.ends_at IS NULL OR g.ends_at > now())
      AND ((g.user_id = uid AND (pid IS NULL OR EXISTS (
        SELECT 1 FROM projects p WHERE p.id = pid AND p.organization_id IS NULL AND p.user_id = uid
      ))) OR (
        g.organization_id = (SELECT organization_id FROM projects WHERE id = pid)
        AND EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = g.organization_id
          AND m.user_id = uid AND m.suspended_at IS NULL AND m.role <> 'guest')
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
  IF NEW.parent_task_id IS NOT NULL OR NEW.status = 'completed'
    OR NEW.capture_context IS NULL OR NEW.capture_context = 'null'::jsonb
    OR coalesce(NEW.capture_context->>'analyze', 'true') = 'false'
    OR (coalesce(NEW.capture_context->>'source', '') NOT IN ('app', 'web', 'shortcut')
      AND coalesce(NEW.capture_context->>'analyze', 'false') <> 'true')
    OR (NEW.project_id IS NOT NULL AND NEW.due_date IS NOT NULL)
    OR EXISTS (SELECT 1 FROM projects WHERE id = NEW.project_id AND key = 'PROC')
    THEN RETURN NEW; END IF;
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
DECLARE j capture_jobs; g feature_grants; t tasks; period_start timestamptz; next_day timestamptz;
BEGIN
  IF daily_limit < 1 THEN RETURN; END IF;
  -- Serialize reservations and shared cooldown checks across replicas.
  PERFORM pg_advisory_xact_lock(55457);
  IF EXISTS (SELECT 1 FROM capture_service_state WHERE id = 'jev' AND paused_until > now()) THEN RETURN; END IF;
  -- Match task deletion and review: task first, then job. Do not hold a job lock
  -- while waiting for a task that a concurrent delete has already locked.
  SELECT t0.* INTO t FROM tasks t0 JOIN capture_jobs j0 ON j0.task_id = t0.id
    WHERE (j0.status = 'pending' AND j0.available_at <= now())
      OR (j0.status = 'processing' AND j0.lease_until < now())
    ORDER BY j0.created_at, j0.id LIMIT 1 FOR UPDATE OF t0 SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO j FROM capture_jobs WHERE task_id = t.id AND (status = 'pending' OR (status = 'processing' AND lease_until < now())) FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF j.status = 'processing' THEN
    RETURN QUERY UPDATE capture_jobs SET status = 'failed', reason = 'interrupted', finished_at = now(), token = NULL
      WHERE id = j.id RETURNING *;
    RETURN;
  END IF;
  -- An operator may have replaced the original grant while this job was paused.
  SELECT * INTO g FROM feature_grants g0 WHERE capture_grant_matches(g0.id, j.user_id, t.project_id)
    ORDER BY (g0.organization_id IS NOT NULL) DESC, g0.created_at, g0.id LIMIT 1 FOR UPDATE;
  IF t.capture_revision <> j.task_revision OR t.status = 'completed' OR g.id IS NULL THEN
    RETURN QUERY UPDATE capture_jobs SET status = 'skipped', reason = 'ineligible_or_changed', finished_at = now()
      WHERE id = j.id RETURNING *;
    RETURN;
  END IF;
  UPDATE capture_jobs SET grant_id = g.id WHERE id = j.id;
  period_start := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  IF (SELECT count(*) FROM capture_jobs WHERE grant_id = g.id AND charged AND reserved_at >= period_start) >= g.monthly_limit
    OR (g.member_limit IS NOT NULL AND (SELECT count(*) FROM capture_jobs
      WHERE grant_id = g.id AND user_id = j.user_id AND charged AND reserved_at >= period_start) >= g.member_limit) THEN
    RETURN QUERY UPDATE capture_jobs SET status = 'skipped', reason = 'quota_exhausted', finished_at = now()
      WHERE id = j.id RETURNING *;
    RETURN;
  END IF;
  IF (SELECT count(*) FROM capture_attempts WHERE reserved_at >=
    (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')) >= daily_limit THEN
    next_day := (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC';
    UPDATE capture_service_state SET paused_until = next_day WHERE id = 'jev';
    RETURN QUERY UPDATE capture_jobs SET reason = 'service_limit', available_at = next_day
      WHERE id = j.id RETURNING *;
    RETURN;
  END IF;
  UPDATE capture_jobs SET status = 'processing', charged = true, reserved_at = now(),
    token = gen_random_uuid(), lease_until = now() + interval '60 seconds', reason = NULL
    WHERE id = j.id RETURNING * INTO j;
  INSERT INTO capture_attempts(id, job_id) VALUES (j.token, j.id);
  RETURN NEXT j;
END $$;
--> statement-breakpoint
-- Circuit state is independent of whether the failed request is safe to replay.
-- Network/5xx failures remain terminal, but must not drain untouched captures.
CREATE FUNCTION pause_capture_service(failure text) RETURNS timestamptz LANGUAGE plpgsql AS $$
DECLARE delay_seconds integer; failures_so_far integer; resume_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(55457);
  UPDATE capture_service_state SET failures = least(failures + 1, 8) WHERE id = 'jev'
    RETURNING failures INTO failures_so_far;
  delay_seconds := least(3600, (CASE WHEN failure IN ('authentication', 'billing') THEN 900 ELSE 30 END)
    * power(2, greatest(0, failures_so_far - 1)))::integer;
  UPDATE capture_service_state SET paused_until = greatest(paused_until, now() + make_interval(secs => delay_seconds))
    WHERE id = 'jev' RETURNING paused_until INTO resume_at;
  RETURN resume_at;
END $$;
--> statement-breakpoint
CREATE FUNCTION defer_task_capture(jid uuid, claim_token uuid, failure text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE resume_at timestamptz;
BEGIN
  resume_at := pause_capture_service(failure);
  UPDATE capture_jobs SET status = 'pending', charged = false, token = NULL, lease_until = NULL,
    reason = failure, available_at = resume_at
    WHERE id = jid AND token = claim_token AND status = 'processing';
END $$;
--> statement-breakpoint
-- Review and undo are atomic with task changes, work over Neon HTTP as well as
-- local Postgres, and use the database revision rather than a client timestamp.
CREATE FUNCTION review_task_capture(uid uuid, tid uuid, action text, writable_projects uuid[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE j capture_jobs; t tasks; destination uuid; number integer; next_revision integer; old_key text;
BEGIN
  SELECT * INTO t FROM tasks WHERE id = tid AND user_id = uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0457'; END IF;
  SELECT * INTO j FROM capture_jobs WHERE task_id = tid AND user_id = uid AND version = 'jev-capture-v1' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Capture not found' USING ERRCODE = 'P0457'; END IF;
  IF (action = 'dismiss' AND (j.status IN ('ready', 'stale', 'failed', 'skipped')
    OR (j.status = 'applied' AND t.capture_revision <> j.applied_revision)))
    OR (action = 'acknowledge' AND j.status = 'applied') THEN
    UPDATE capture_jobs SET status = 'dismissed' WHERE id = j.id;
    RETURN;
  END IF;
  IF action = 'apply' THEN
    IF j.status <> 'ready' OR t.capture_revision <> j.task_revision
      OR EXISTS (SELECT 1 FROM tasks WHERE parent_task_id = tid) THEN
      RAISE EXCEPTION 'Task changed; edit its fields directly' USING ERRCODE = 'P0457';
    END IF;
    IF nullif(j.suggestions->'project', 'null'::jsonb) IS NULL AND nullif(j.suggestions->'date', 'null'::jsonb) IS NULL THEN
      RAISE EXCEPTION 'No field changes to apply' USING ERRCODE = 'P0457';
    END IF;
    IF nullif(j.suggestions->'project', 'null'::jsonb) IS NOT NULL THEN
      destination := (j.suggestions->'project'->>'id')::uuid;
      IF t.project_id IS NOT NULL OR NOT (destination = ANY(writable_projects)) THEN
        RAISE EXCEPTION 'Project changed or unavailable' USING ERRCODE = 'P0457';
      END IF;
      UPDATE projects SET next_task_number = next_task_number + 1 WHERE id = destination AND NOT is_archived
        RETURNING next_task_number - 1 INTO number;
      IF NOT FOUND THEN RAISE EXCEPTION 'Project unavailable' USING ERRCODE = 'P0457'; END IF;
    END IF;
    IF nullif(j.suggestions->'date', 'null'::jsonb) IS NOT NULL AND t.due_date IS NOT NULL THEN
      RAISE EXCEPTION 'Date already selected' USING ERRCODE = 'P0457';
    END IF;
    IF nullif(j.suggestions->'date', 'null'::jsonb) IS NOT NULL AND (
      (j.suggestions->'date'->>'precision' = 'time' AND (j.suggestions->'date'->>'dueDate')::timestamptz < now())
      OR (j.suggestions->'date'->>'precision' = 'date' AND (j.suggestions->'date'->>'localDate')::date
        < (now() AT TIME ZONE (j.suggestions->'date'->>'timeZone'))::date)
    ) THEN RAISE EXCEPTION 'Suggested date is in the past' USING ERRCODE = 'P0457'; END IF;
    UPDATE tasks SET
      project_id = coalesce(destination, project_id), task_number = coalesce(number, task_number),
      due_date = CASE WHEN nullif(j.suggestions->'date', 'null'::jsonb) IS NOT NULL THEN ((j.suggestions->'date'->>'dueDate')::timestamptz AT TIME ZONE 'UTC') ELSE due_date END,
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
    IF nullif(j.suggestions->'project', 'null'::jsonb) IS NOT NULL THEN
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
