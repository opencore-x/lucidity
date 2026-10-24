CREATE TABLE "fast_ai_usage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"source" varchar(24) NOT NULL,
	"reserved_micros" bigint NOT NULL,
	"cost_micros" bigint,
	"reserved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "fast_ai_usage_amounts" CHECK ("fast_ai_usage"."reserved_micros" > 0 and ("fast_ai_usage"."cost_micros" is null or "fast_ai_usage"."cost_micros" >= 0)),
	CONSTRAINT "fast_ai_usage_source" CHECK ("fast_ai_usage"."source" in ('command', 'capture', 'day_plan'))
);
--> statement-breakpoint
ALTER TABLE "fast_ai_usage" ADD CONSTRAINT "fast_ai_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fast_ai_usage_week" ON "fast_ai_usage" USING btree ("user_id","reserved_at");
--> statement-breakpoint
-- Beta access is account-wide; distribution channels already control signups.
-- Preserve operator-managed grants and their organization/privacy scope.
INSERT INTO feature_grants(id, user_id, feature, source, monthly_limit, reason)
SELECT gen_random_uuid(), id, 'smart_capture', 'complimentary', 1000000, 'Fast AI beta'
FROM users ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION grant_fast_ai_beta() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO feature_grants(id, user_id, feature, source, monthly_limit, reason)
  VALUES (gen_random_uuid(), NEW.id, 'smart_capture', 'complimentary', 1000000, 'Fast AI beta')
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER grant_fast_ai_beta AFTER INSERT ON users FOR EACH ROW EXECUTE FUNCTION grant_fast_ai_beta();
--> statement-breakpoint
CREATE FUNCTION fast_ai_week_start() RETURNS timestamptz LANGUAGE sql STABLE AS $$
  SELECT date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
$$;
--> statement-breakpoint
-- The same lock as capture's daily fuse: requests on different API replicas
-- cannot admit work against the same remaining balance. Values are micro-USD.
CREATE FUNCTION reserve_fast_ai(uid uuid, attempt uuid, origin text, daily_limit integer)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE held bigint := 10000;
BEGIN
  PERFORM pg_advisory_xact_lock(55457);
  IF EXISTS (SELECT 1 FROM fast_ai_usage WHERE id = attempt) THEN RETURN 'duplicate'; END IF;
  IF COALESCE((SELECT sum(COALESCE(cost_micros, reserved_micros)) FROM fast_ai_usage
    WHERE user_id = uid AND reserved_at >= fast_ai_week_start()), 0) + held > 5000000 THEN
    RETURN 'weekly_limit';
  END IF;
  IF EXISTS (SELECT 1 FROM capture_service_state WHERE id = 'jev' AND paused_until > now()) THEN RETURN 'service_paused'; END IF;
  IF origin = 'capture' THEN
    -- claim_task_capture already reserved the daily slot. Reusing a started or
    -- foreign token must never start a second inference.
    IF NOT EXISTS (SELECT 1 FROM capture_attempts a JOIN capture_jobs j ON j.id = a.job_id
      WHERE a.id = attempt AND a.started_at IS NULL AND j.user_id = uid AND j.token = attempt
        AND j.status = 'processing') THEN RETURN 'duplicate'; END IF;
  ELSE
    IF daily_limit < 1 OR (SELECT count(*) FROM capture_attempts WHERE reserved_at >=
      date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') >= daily_limit THEN RETURN 'daily_limit'; END IF;
    INSERT INTO capture_attempts(id) VALUES (attempt);
  END IF;
  INSERT INTO fast_ai_usage(id, user_id, source, reserved_micros) VALUES (attempt, uid, origin, held);
  UPDATE capture_attempts SET started_at = now() WHERE id = attempt;
  RETURN 'allowed';
END $$;
--> statement-breakpoint
CREATE FUNCTION settle_fast_ai(attempt uuid, actual bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE held bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(55457);
  IF actual < 0 THEN RAISE EXCEPTION 'Invalid usage cost'; END IF;
  UPDATE fast_ai_usage SET cost_micros = actual, settled_at = now()
    WHERE id = attempt AND settled_at IS NULL RETURNING reserved_micros INTO held;
  -- A provider price/contract change must stop new requests until inspected.
  -- NULL means unknown billing and deliberately retains the reservation.
  IF actual > held THEN
    UPDATE capture_service_state SET paused_until = greatest(paused_until, now() + interval '1 day') WHERE id = 'jev';
  END IF;
END $$;
