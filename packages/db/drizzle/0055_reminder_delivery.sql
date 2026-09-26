CREATE TABLE "reminder_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"occurrence_id" uuid,
	"delivery_key" varchar(150) NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"state" varchar(16) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"ticket_id" varchar(200),
	"token_used" varchar(200),
	"sent_at" timestamp with time zone,
	"receipt_status" varchar(30),
	"receipt_checked_at" timestamp with time zone,
	"last_error" varchar(200),
	CONSTRAINT "reminder_deliveries_device_key" UNIQUE("device_id","delivery_key")
);
--> statement-breakpoint
CREATE TABLE "reminder_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"push_token" varchar(200) NOT NULL,
	"app_id" varchar(100) NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"registration_revision" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminder_devices_push_token_unique" UNIQUE("push_token")
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "reminder_updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "task_occurrences" ADD COLUMN "reminder_updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_device_id_reminder_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."reminder_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_occurrence_id_task_occurrences_id_fk" FOREIGN KEY ("occurrence_id") REFERENCES "public"."task_occurrences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_devices" ADD CONSTRAINT "reminder_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reminder_deliveries_queue_idx" ON "reminder_deliveries" USING btree ("state","next_attempt_at");
--> statement-breakpoint
-- A reminder changed or reopened after its time must not be replayed by a delayed sweep.
CREATE FUNCTION stamp_task_reminder() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reminder_at IS DISTINCT FROM OLD.reminder_at OR
      (OLD.status = 'completed' AND NEW.status <> 'completed') OR
      (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL) THEN
    NEW.reminder_updated_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_stamp_reminder BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION stamp_task_reminder();
CREATE FUNCTION stamp_occurrence_reminder() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reminder_at IS DISTINCT FROM OLD.reminder_at OR NEW.state IS DISTINCT FROM OLD.state THEN
    NEW.reminder_updated_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER task_occurrences_stamp_reminder BEFORE UPDATE ON task_occurrences FOR EACH ROW EXECUTE FUNCTION stamp_occurrence_reminder();

--> statement-breakpoint
CREATE FUNCTION register_reminder_device(device_id uuid, owner_id uuid, token text, app text, revision bigint DEFAULT 0) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE registered uuid;
BEGIN
  -- Registration is infrequent. Serialize both token and installation-ID uniqueness.
  PERFORM pg_advisory_xact_lock(hashtext('lucidity.reminder_devices'));
  SELECT id INTO registered FROM reminder_devices WHERE push_token = token;
  IF registered IS NOT NULL THEN
    UPDATE reminder_devices SET user_id = owner_id, app_id = app, disabled = false, registration_revision = revision, updated_at = now() WHERE id = registered AND registration_revision <= revision;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stale device registration' USING ERRCODE = '40001'; END IF;
    RETURN registered;
  END IF;
  INSERT INTO reminder_devices(id, user_id, push_token, app_id, registration_revision) VALUES(device_id, owner_id, token, app, revision)
    ON CONFLICT(id) DO UPDATE SET push_token = excluded.push_token, app_id = excluded.app_id,
      disabled = false, registration_revision = revision, updated_at = now()
      WHERE reminder_devices.user_id = owner_id AND reminder_devices.registration_revision <= revision
    RETURNING id INTO registered;
  IF registered IS NULL THEN RAISE EXCEPTION 'Use a new installation ID' USING ERRCODE = '42501'; END IF;
  RETURN registered;
END $$;
