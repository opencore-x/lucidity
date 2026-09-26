CREATE TABLE "task_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"actor_id" uuid,
	"actor_kind" varchar(20) NOT NULL,
	"agent_provider" varchar(30),
	"agent_model" varchar(100),
	"agent_client" varchar(100),
	"type" varchar(40) NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_events_timeline_idx" ON "task_events" USING btree ("task_id","created_at","id");
--> statement-breakpoint
-- Capture the actual row transition inside the same transaction as the mutation.
-- Position, timer ticks, review stamps and smart-capture bookkeeping are not activity.
CREATE FUNCTION record_task_activity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  actor jsonb := nullif(current_setting('lucidity.task_actor', true), '')::jsonb;
  previous jsonb;
  current jsonb;
  changes jsonb := '[]'::jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    previous := jsonb_build_object(
      'title', OLD.title, 'description', OLD.description, 'status', OLD.status,
      'dueDate', OLD.due_date AT TIME ZONE 'UTC',
      'reminderAt', OLD.reminder_at AT TIME ZONE 'UTC',
      'recurringFrequency', OLD.recurring_frequency, 'projectId', OLD.project_id,
      'milestoneId', OLD.milestone_id, 'parentTaskId', OLD.parent_task_id,
      'assigneeId', OLD.assignee_id, 'priority', OLD.priority);
    current := jsonb_build_object(
      'title', NEW.title, 'description', NEW.description, 'status', NEW.status,
      'dueDate', NEW.due_date AT TIME ZONE 'UTC',
      'reminderAt', NEW.reminder_at AT TIME ZONE 'UTC',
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
CREATE TRIGGER tasks_record_activity AFTER INSERT OR UPDATE ON tasks
FOR EACH ROW EXECUTE FUNCTION record_task_activity();
