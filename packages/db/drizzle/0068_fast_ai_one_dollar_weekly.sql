-- One policy for admission and percentage reporting. Every account gets $1/week.
-- The planned paid tier is not active yet. Existing ledger entries still count.
CREATE FUNCTION fast_ai_policy()
RETURNS TABLE (weekly_limit_micros bigint, reservation_micros bigint)
LANGUAGE sql IMMUTABLE AS $$
  SELECT 1000000::bigint, 10000::bigint
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION reserve_fast_ai(uid uuid, attempt uuid, origin text, daily_limit integer)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE held bigint; weekly_limit bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(55457);
  SELECT reservation_micros, weekly_limit_micros INTO STRICT held, weekly_limit FROM fast_ai_policy();
  IF EXISTS (SELECT 1 FROM fast_ai_usage WHERE id = attempt) THEN RETURN 'duplicate'; END IF;
  IF COALESCE((SELECT sum(COALESCE(cost_micros, reserved_micros)) FROM fast_ai_usage
    WHERE user_id = uid AND reserved_at >= fast_ai_week_start()), 0) + held > weekly_limit THEN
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
