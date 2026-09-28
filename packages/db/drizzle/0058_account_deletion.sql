CREATE TABLE "account_deletions" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"identity_hash" varchar(64) NOT NULL,
	"legacy_identity_hash" varchar(64),
	"clerk_id" varchar,
	"legacy_clerk_id" varchar,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_deletions_identity_hash_unique" UNIQUE("identity_hash"),
	CONSTRAINT "account_deletions_legacy_identity_hash_unique" UNIQUE("legacy_identity_hash")
);
--> statement-breakpoint
CREATE FUNCTION reject_deleted_account_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE identity text;
BEGIN
  FOR identity IN SELECT value FROM unnest(ARRAY[NEW.clerk_id, NEW.legacy_clerk_id]) value WHERE value IS NOT NULL ORDER BY value LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(identity, 442));
    IF EXISTS (SELECT 1 FROM account_deletions WHERE
      identity_hash = encode(sha256(convert_to(identity, 'UTF8')), 'hex') OR
      legacy_identity_hash = encode(sha256(convert_to(identity, 'UTF8')), 'hex')) THEN
      RAISE EXCEPTION 'Account deleted' USING ERRCODE = 'P0441';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER users_deleted_identity BEFORE INSERT OR UPDATE OF clerk_id, legacy_clerk_id ON users
FOR EACH ROW EXECUTE FUNCTION reject_deleted_account_identity();
--> statement-breakpoint
-- The local deletion and its durable Clerk outbox commit together, including on Neon HTTP.
CREATE FUNCTION delete_lucidity_account(owner_id uuid, confirmation text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE account users; identity text; personal_projects uuid[]; personal_tasks uuid[];
  anonymous_id CONSTANT uuid := '00000000-0000-0000-0000-000000000442';
BEGIN
  SELECT * INTO account FROM users WHERE id = owner_id;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM account_deletions WHERE user_id = owner_id) THEN RETURN; END IF;
    RAISE EXCEPTION 'Account unavailable' USING ERRCODE = 'P0441';
  END IF;
  IF account.clerk_id IS NULL OR confirmation IS DISTINCT FROM account.email THEN
    RAISE EXCEPTION 'Type the account email exactly to confirm deletion.' USING ERRCODE = 'P0442';
  END IF;
  FOR identity IN SELECT value FROM unnest(ARRAY[account.clerk_id, account.legacy_clerk_id]) value WHERE value IS NOT NULL ORDER BY value LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(identity, 442));
  END LOOP;
  -- Serialize ownership checks with membership/task changes and concurrent deletions.
  LOCK TABLE projects, project_members, tasks, milestones, comments, time_sessions, organization_members IN SHARE ROW EXCLUSIVE MODE;
  SELECT * INTO account FROM users WHERE id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF confirmation IS DISTINCT FROM account.email THEN
    RAISE EXCEPTION 'The account email changed. Reload and confirm again.' USING ERRCODE = 'P0442';
  END IF;
  IF EXISTS (
    SELECT 1 FROM organization_members mine WHERE mine.user_id = owner_id AND mine.role = 'owner' AND mine.suspended_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM organization_members other WHERE other.organization_id = mine.organization_id
      AND other.user_id <> owner_id AND other.role = 'owner' AND other.suspended_at IS NULL)
  ) THEN
    RAISE EXCEPTION 'Make another member an owner or delete the organization before deleting your account.' USING ERRCODE = 'P0442';
  END IF;
  SELECT coalesce(array_agg(id), '{}') INTO personal_projects FROM projects WHERE user_id = owner_id AND organization_id IS NULL;
  IF EXISTS (SELECT 1 FROM project_members WHERE project_id = ANY(personal_projects) AND user_id <> owner_id)
    OR EXISTS (SELECT 1 FROM tasks WHERE project_id = ANY(personal_projects) AND user_id <> owner_id)
    OR EXISTS (SELECT 1 FROM milestones WHERE project_id = ANY(personal_projects) AND user_id <> owner_id)
    OR EXISTS (SELECT 1 FROM comments c JOIN tasks t ON t.id = c.task_id WHERE t.project_id = ANY(personal_projects) AND c.user_id <> owner_id)
    OR EXISTS (SELECT 1 FROM time_sessions s JOIN tasks t ON t.id = s.task_id WHERE t.project_id = ANY(personal_projects) AND s.user_id <> owner_id)
  THEN
    RAISE EXCEPTION 'Resolve your shared personal projects first: move them to an organization or delete them explicitly in Projects.' USING ERRCODE = 'P0442';
  END IF;

  INSERT INTO account_deletions(user_id, identity_hash, legacy_identity_hash, clerk_id, legacy_clerk_id)
  VALUES(owner_id, encode(sha256(convert_to(account.clerk_id, 'UTF8')), 'hex'),
    encode(sha256(convert_to(account.legacy_clerk_id, 'UTF8')), 'hex'), account.clerk_id, account.legacy_clerk_id);
  INSERT INTO users(id, email, name) VALUES(anonymous_id, 'deleted-account@lucidity.invalid', 'Deleted account') ON CONFLICT(id) DO NOTHING;

  -- Remove our journal routing state before content, including an unfinished migration.
  DELETE FROM journal_storage WHERE user_id = owner_id;
  DELETE FROM proposals WHERE user_id = owner_id;
  DELETE FROM journal_days WHERE user_id = owner_id;
  SELECT coalesce(array_agg(id), '{}') INTO personal_tasks FROM tasks
    WHERE (user_id = owner_id AND project_id IS NULL) OR project_id = ANY(personal_projects);
  -- An old cross-project child must survive even when its parent is removed.
  UPDATE tasks SET parent_task_id = NULL WHERE parent_task_id = ANY(personal_tasks);
  DELETE FROM tasks WHERE id = ANY(personal_tasks);
  DELETE FROM projects WHERE id = ANY(personal_projects);

  -- Preserve collaborators' work without retaining this person's identity.
  UPDATE organizations SET created_by = anonymous_id WHERE created_by = owner_id;
  UPDATE projects SET user_id = anonymous_id WHERE user_id = owner_id;
  UPDATE tasks SET user_id = anonymous_id WHERE user_id = owner_id;
  UPDATE milestones SET user_id = anonymous_id WHERE user_id = owner_id;
  UPDATE project_members SET invited_by = NULL WHERE invited_by = owner_id;
  UPDATE organization_members SET invited_by = NULL WHERE invited_by = owner_id;
  DELETE FROM comments WHERE user_id = owner_id;
  DELETE FROM time_sessions WHERE user_id = owner_id;
  DELETE FROM notifications WHERE actor_id = owner_id;
  DELETE FROM invitations WHERE lower(email) = lower(account.email) OR invited_by = owner_id;
  DELETE FROM api_keys WHERE user_id = owner_id;
  DELETE FROM users WHERE id = owner_id;
END;
$$;
