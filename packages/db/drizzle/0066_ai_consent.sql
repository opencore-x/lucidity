CREATE TABLE "ai_consents" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"granted" boolean NOT NULL,
	"disclosure_version" varchar(32) NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_consents" ADD CONSTRAINT "ai_consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- The grant alone, without consent: what the app uses to decide whether to ask at all.
CREATE FUNCTION capture_grant_active(gid uuid, uid uuid, pid uuid) RETURNS boolean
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
-- Every sender already asks this function (the insert trigger, the worker's claim and
-- its recheck before transmitting, quick actions, day planning), so consent belongs here.
-- Withdrawing it also skips jobs that were queued while it was given.
CREATE OR REPLACE FUNCTION capture_grant_matches(gid uuid, uid uuid, pid uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT capture_grant_active(gid, uid, pid)
    AND EXISTS (SELECT 1 FROM ai_consents c WHERE c.user_id = uid AND c.granted)
$$;
