CREATE TABLE "task_occurrences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"ordinal" integer NOT NULL,
	"scheduled_date" date NOT NULL,
	"due_date" date NOT NULL,
	"state" varchar(16) DEFAULT 'pending' NOT NULL,
	"reminder_at" timestamp with time zone,
	"one_time_reminder_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_occurrences_identity" UNIQUE("task_id","version","ordinal")
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "recurrence_anchor" date;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "recurrence_time_zone" varchar(100) DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "recurrence_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "current_occurrence_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "recurring_reminder" jsonb;--> statement-breakpoint
ALTER TABLE "task_events" ADD COLUMN "occurrence_id" uuid;--> statement-breakpoint
ALTER TABLE "task_events" ADD COLUMN "occurrence_date" date;--> statement-breakpoint
ALTER TABLE "task_occurrences" ADD CONSTRAINT "task_occurrences_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_occurrences_history_idx" ON "task_occurrences" USING btree ("task_id","scheduled_date","id");--> statement-breakpoint
CREATE INDEX "task_occurrences_reminder_idx" ON "task_occurrences" USING btree ("reminder_at");
--> statement-breakpoint
ALTER TABLE task_occurrences ADD CONSTRAINT task_occurrences_state_check
  CHECK (state IN ('pending', 'completed', 'skipped', 'cancelled'));

-- Every date is calculated from the original anchor, never from a clamped February date.
CREATE FUNCTION recurrence_date(anchor date, frequency text, ordinal integer) RETURNS date
  LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE frequency
    WHEN 'daily' THEN anchor + ordinal
    WHEN 'weekly' THEN anchor + ordinal * 7
    WHEN 'monthly' THEN (anchor + make_interval(months => ordinal))::date
    WHEN 'yearly' THEN (anchor + make_interval(years => ordinal))::date END
$$;
CREATE FUNCTION occurrence_reminder(due date, rule jsonb, zone text) RETURNS timestamptz
  LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN rule IS NULL THEN NULL ELSE
    ((due - (rule->>'daysBefore')::integer) + (rule->>'time')::time) AT TIME ZONE zone END
$$;
--> statement-breakpoint
CREATE FUNCTION prepare_task_recurrence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('lucidity.recurrence_projection', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.recurring_frequency IS NOT NULL AND NEW.recurring_frequency IS NOT NULL
      AND NEW.status IS DISTINCT FROM OLD.status AND (NEW.status = 'completed' OR OLD.status = 'completed') THEN
    RAISE EXCEPTION 'Update the selected occurrence instead of the series status' USING ERRCODE = '55000';
  END IF;
  IF NEW.recurring_frequency IS NULL OR NEW.due_date IS NULL THEN
    IF TG_OP = 'UPDATE' AND OLD.recurring_frequency IS NOT NULL THEN
      NEW.reminder_at := NULL; NEW.due_date_precision := 'date'; NEW.due_time_zone := 'UTC';
    END IF;
    NEW.recurring_frequency := NULL;
    NEW.recurring_reminder := NULL;
    NEW.current_occurrence_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.recurring_frequency NOT IN ('daily', 'weekly', 'monthly', 'yearly') OR NOT EXISTS (
      SELECT 1 FROM pg_timezone_names WHERE name = NEW.recurrence_time_zone) THEN
    RAISE EXCEPTION 'Invalid recurrence rule' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.recurrence_anchor := coalesce(NEW.recurrence_anchor, NEW.due_date::date);
    NEW.due_date := NEW.recurrence_anchor;
    NEW.recurrence_version := 1;
  ELSIF NEW.recurring_frequency IS DISTINCT FROM OLD.recurring_frequency
      OR NEW.due_date IS DISTINCT FROM OLD.due_date
      OR NEW.recurrence_anchor IS DISTINCT FROM OLD.recurrence_anchor
      OR OLD.recurrence_anchor IS NULL THEN
    NEW.recurrence_anchor := CASE WHEN NEW.recurrence_anchor IS DISTINCT FROM OLD.recurrence_anchor THEN coalesce(NEW.recurrence_anchor, NEW.due_date::date) ELSE NEW.due_date::date END;
    NEW.due_date := NEW.recurrence_anchor;
    NEW.recurrence_version := OLD.recurrence_version + 1;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_prepare_recurrence BEFORE INSERT OR UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION prepare_task_recurrence();
--> statement-breakpoint
-- A bounded forward window is maintained by the server worker, independently of completion.
-- Past unfinished rows stay pending in history; they never block subsequent birthdays.
CREATE FUNCTION maintain_task_occurrences(series_id uuid, as_of timestamptz DEFAULT now()) RETURNS void
  LANGUAGE plpgsql AS $$
DECLARE series tasks; today date; first_index integer; last_index integer; window_size integer;
  chosen task_occurrences; previous_projection text;
BEGIN
  SELECT * INTO series FROM tasks WHERE id = series_id FOR UPDATE;
  IF series.id IS NULL OR series.deleted_at IS NOT NULL THEN RETURN; END IF;
  today := (as_of AT TIME ZONE series.recurrence_time_zone)::date;
  UPDATE task_occurrences SET state = 'cancelled', reminder_at = NULL
    WHERE task_id = series_id AND state = 'pending' AND due_date >= today
      AND (series.recurring_frequency IS NULL OR version <> series.recurrence_version);
  IF series.recurring_frequency IS NULL OR series.recurrence_anchor IS NULL THEN RETURN; END IF;
  first_index := greatest(0, CASE series.recurring_frequency
    WHEN 'daily' THEN today - series.recurrence_anchor
    WHEN 'weekly' THEN (today - series.recurrence_anchor) / 7
    WHEN 'monthly' THEN (extract(year FROM today)::integer - extract(year FROM series.recurrence_anchor)::integer) * 12
      + extract(month FROM today)::integer - extract(month FROM series.recurrence_anchor)::integer
    WHEN 'yearly' THEN extract(year FROM today)::integer - extract(year FROM series.recurrence_anchor)::integer END);
  -- Completing far in advance still extends the window beyond the selected occurrence.
  SELECT greatest(first_index, coalesce(max(ordinal) FILTER (WHERE state IN ('completed', 'skipped')), 0))
    INTO first_index FROM task_occurrences WHERE task_id = series_id AND version = series.recurrence_version;
  window_size := CASE series.recurring_frequency WHEN 'daily' THEN 45 WHEN 'weekly' THEN 16 WHEN 'monthly' THEN 12 ELSE 3 END;
  last_index := first_index + window_size;
  INSERT INTO task_occurrences(task_id, version, ordinal, scheduled_date, due_date, one_time_reminder_at, state, completed_at)
    SELECT series_id, series.recurrence_version, n, recurrence_date(series.recurrence_anchor, series.recurring_frequency, n),
      recurrence_date(series.recurrence_anchor, series.recurring_frequency, n), CASE WHEN n = 0 THEN series.reminder_at AT TIME ZONE 'UTC' END,
      CASE WHEN n = 0 AND series.status = 'completed' THEN 'completed' ELSE 'pending' END,
      CASE WHEN n = 0 AND series.status = 'completed' THEN series.completed_at AT TIME ZONE 'UTC' END
    FROM (SELECT 0 AS n UNION SELECT generate_series(first_index, last_index)) indices
    ON CONFLICT(task_id, version, ordinal) DO NOTHING;
  UPDATE task_occurrences SET reminder_at = coalesce(one_time_reminder_at, occurrence_reminder(due_date, series.recurring_reminder, series.recurrence_time_zone))
    WHERE task_id = series_id AND version = series.recurrence_version AND state = 'pending'
      AND reminder_at IS DISTINCT FROM coalesce(one_time_reminder_at, occurrence_reminder(due_date, series.recurring_reminder, series.recurrence_time_zone));
  SELECT * INTO chosen FROM task_occurrences WHERE task_id = series_id AND version = series.recurrence_version
    AND state = 'pending' AND due_date >= today ORDER BY due_date, ordinal LIMIT 1;
  IF chosen.id IS NOT NULL AND (series.current_occurrence_id IS DISTINCT FROM chosen.id OR series.due_date::date IS DISTINCT FROM chosen.due_date OR series.reminder_at IS DISTINCT FROM (chosen.one_time_reminder_at AT TIME ZONE 'UTC')) THEN
    previous_projection := current_setting('lucidity.recurrence_projection', true);
    PERFORM set_config('lucidity.recurrence_projection', 'on', true);
    UPDATE tasks SET current_occurrence_id = chosen.id, due_date = chosen.due_date, due_date_precision = 'date', due_time_zone = 'UTC', reminder_at = chosen.one_time_reminder_at AT TIME ZONE 'UTC',
      status = CASE WHEN current_occurrence_id = chosen.id OR (current_occurrence_id IS NULL AND due_date::date = chosen.due_date AND status <> 'completed') THEN status ELSE 'pending'::task_status END,
      completed_at = NULL, updated_at = now() WHERE id = series_id;
    PERFORM set_config('lucidity.recurrence_projection', coalesce(previous_projection, ''), true);
  END IF;
END $$;
CREATE FUNCTION sync_task_occurrences() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('lucidity.recurrence_projection', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.recurrence_version = OLD.recurrence_version AND NEW.reminder_at IS DISTINCT FROM OLD.reminder_at THEN
    UPDATE task_occurrences SET one_time_reminder_at = NEW.reminder_at AT TIME ZONE 'UTC' WHERE id = NEW.current_occurrence_id;
  END IF;
  PERFORM maintain_task_occurrences(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_sync_occurrences AFTER INSERT OR UPDATE OF recurrence_anchor, reminder_at, due_date, recurring_frequency, recurrence_time_zone, recurring_reminder, deleted_at ON tasks
  FOR EACH ROW EXECUTE FUNCTION sync_task_occurrences();
--> statement-breakpoint
CREATE FUNCTION record_occurrence_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor jsonb := nullif(current_setting('lucidity.task_actor', true), '')::jsonb; changes jsonb := '[]'::jsonb;
BEGIN
  IF NEW.state = 'cancelled' THEN RETURN NEW; END IF;
  IF NEW.state IS DISTINCT FROM OLD.state THEN
    changes := changes || jsonb_build_array(jsonb_build_object('field', 'status', 'from', OLD.state, 'to', NEW.state));
  END IF;
  IF NEW.due_date IS DISTINCT FROM OLD.due_date THEN
    changes := changes || jsonb_build_array(jsonb_build_object('field', 'dueDate', 'from', OLD.due_date, 'to', NEW.due_date));
  END IF;
  IF changes = '[]'::jsonb THEN RETURN NEW; END IF;
  INSERT INTO task_events(task_id, occurrence_id, occurrence_date, actor_id, actor_kind,
    agent_provider, agent_model, agent_client, type, changes)
    VALUES(NEW.task_id, NEW.id, NEW.scheduled_date, (actor->>'userId')::uuid, coalesce(actor->>'kind', 'unknown'),
      actor->>'agentProvider', actor->>'agentModel', actor->>'agentClient', 'occurrence', changes);
  RETURN NEW;
END $$;
CREATE TRIGGER task_occurrences_record_activity AFTER UPDATE ON task_occurrences
  FOR EACH ROW EXECUTE FUNCTION record_occurrence_activity();

-- Task lock comes first in every writer, including maintenance and notification claims.
CREATE FUNCTION update_task_occurrence(series_id uuid, occurrence_id uuid, desired_state text, changed_date date)
  RETURNS void LANGUAGE plpgsql AS $$
DECLARE series tasks; occurrence task_occurrences;
BEGIN
  SELECT * INTO series FROM tasks WHERE id = series_id FOR UPDATE;
  IF series.id IS NULL OR series.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Task not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO occurrence FROM task_occurrences WHERE id = occurrence_id AND task_id = series_id FOR UPDATE;
  IF occurrence.id IS NULL THEN RAISE EXCEPTION 'Occurrence not found' USING ERRCODE = 'P0002'; END IF;
  IF occurrence.state = 'cancelled' THEN RAISE EXCEPTION 'This occurrence was cancelled by a series edit' USING ERRCODE = '55000'; END IF;
  IF desired_state IS NOT NULL AND desired_state NOT IN ('pending', 'completed', 'skipped') THEN
    RAISE EXCEPTION 'Invalid occurrence state' USING ERRCODE = '22023';
  END IF;
  UPDATE task_occurrences SET state = coalesce(desired_state, state), due_date = coalesce(changed_date, due_date),
    completed_at = CASE WHEN desired_state = 'completed' THEN coalesce(completed_at, now())
      WHEN desired_state IS NOT NULL THEN NULL ELSE completed_at END,
    reminder_at = coalesce(one_time_reminder_at, occurrence_reminder(coalesce(changed_date, due_date), series.recurring_reminder, series.recurrence_time_zone))
    WHERE id = occurrence_id;
  PERFORM maintain_task_occurrences(series_id);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION record_task_edit_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor jsonb := nullif(current_setting('lucidity.task_actor', true), '')::jsonb;
  previous jsonb;
  current jsonb;
  changes jsonb := '[]'::jsonb;
BEGIN
  IF current_setting('lucidity.recurrence_projection', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    previous := jsonb_build_object(
      'title', OLD.title, 'description', OLD.description, 'status', OLD.status,
      'dueDate', OLD.due_date AT TIME ZONE 'UTC',
      'reminderAt', OLD.reminder_at AT TIME ZONE 'UTC',
      'recurrenceTimeZone', OLD.recurrence_time_zone, 'recurringReminder', OLD.recurring_reminder::text,
      'recurringFrequency', OLD.recurring_frequency, 'projectId', OLD.project_id,
      'milestoneId', OLD.milestone_id, 'parentTaskId', OLD.parent_task_id,
      'assigneeId', OLD.assignee_id, 'priority', OLD.priority);
    current := jsonb_build_object(
      'title', NEW.title, 'description', NEW.description, 'status', NEW.status,
      'dueDate', NEW.due_date AT TIME ZONE 'UTC',
      'reminderAt', NEW.reminder_at AT TIME ZONE 'UTC',
      'recurrenceTimeZone', NEW.recurrence_time_zone, 'recurringReminder', NEW.recurring_reminder::text,
      'recurringFrequency', NEW.recurring_frequency, 'projectId', NEW.project_id,
      'milestoneId', NEW.milestone_id, 'parentTaskId', NEW.parent_task_id,
      'assigneeId', NEW.assignee_id, 'priority', NEW.priority);
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'field', key, 'from', previous -> key, 'to', value) ORDER BY key), '[]'::jsonb)
    INTO changes FROM jsonb_each(current)
    WHERE value IS DISTINCT FROM previous -> key;
    IF changes = '[]'::jsonb THEN RETURN NEW; END IF;
  END IF;

  INSERT INTO task_events (task_id, actor_id, actor_kind,
    agent_provider, agent_model, agent_client, type, changes)
  VALUES (NEW.id, (actor ->> 'userId')::uuid, coalesce(actor ->> 'kind', 'unknown'),
    actor ->> 'agentProvider', actor ->> 'agentModel', actor ->> 'agentClient',
    CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END, changes);
  RETURN NEW;
END;
$$;

--> statement-breakpoint
-- Preserve existing absolute reminder_at values as one-time reminders. No invented completion history.
UPDATE tasks SET recurrence_time_zone = coalesce(
  (SELECT name FROM pg_timezone_names WHERE name = coalesce(tasks.due_time_zone, tasks.capture_context->>'timeZone') LIMIT 1), 'UTC')
  WHERE recurring_frequency IS NOT NULL AND deleted_at IS NULL;
