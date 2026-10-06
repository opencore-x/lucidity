-- Functions that take row/table locks before writing sync source tables must
-- enter the same barrier as triggers and uploads.
-- Account ownership checks also cover collaborator comments and time sessions.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION maintain_task_occurrences(series_id uuid, as_of timestamptz DEFAULT now()) RETURNS void
  LANGUAGE plpgsql AS $$
DECLARE series tasks; today date; first_index integer; last_index integer; window_size integer;
  chosen task_occurrences; previous_projection text;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(721439811123);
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION update_task_occurrence(series_id uuid, occurrence_id uuid, desired_state text, changed_date date)
  RETURNS void LANGUAGE plpgsql AS $$
DECLARE series tasks; occurrence task_occurrences;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(721439811123);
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
CREATE OR REPLACE FUNCTION trash_task(root_id uuid, actor_id uuid, batch_id uuid) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE touched uuid[];
BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
  PERFORM 1 FROM tasks WHERE id = root_id FOR UPDATE;
  WITH RECURSIVE subtree AS (
    SELECT id FROM tasks WHERE id = root_id AND deleted_at IS NULL
    UNION
    SELECT t.id FROM tasks t JOIN subtree s ON t.parent_task_id = s.id WHERE t.deleted_at IS NULL
  ), changed AS (
    UPDATE tasks SET deleted_at = clock_timestamp(), deleted_by = actor_id,
      deletion_batch_id = batch_id, active_timer_started_at = NULL
    WHERE id IN (SELECT id FROM subtree) RETURNING id
  ) SELECT array_agg(id) INTO touched FROM changed;
  -- Leased analysis must not later modify or leak a trashed task. Preserve the quota ledger.
  UPDATE capture_jobs SET status = 'deleted', token = NULL, lease_until = NULL,
    suggestions = NULL, previous = NULL, finished_at = now() WHERE task_id = ANY(touched);
  UPDATE focus_sessions SET status = 'ended', ended_at = now(), resumed_at = NULL,
    revision = revision + 1 WHERE task_id = ANY(touched) AND status IN ('running', 'paused');
  RETURN coalesce(touched, ARRAY[]::uuid[]);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION restore_task(root_id uuid) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE root tasks; row_id uuid; restored uuid[] := ARRAY[]::uuid[];
BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
  SELECT * INTO root FROM tasks WHERE id = root_id FOR UPDATE;
  IF root.id IS NULL OR root.deleted_at IS NULL THEN RETURN restored; END IF;
  IF root.deleted_at <= now() - interval '30 days' THEN
    RAISE EXCEPTION 'The 30-day restore window has expired' USING ERRCODE = '55000';
  END IF;
  IF EXISTS(SELECT 1 FROM tasks WHERE id = root.parent_task_id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Restore the parent task first' USING ERRCODE = '55000';
  END IF;
  PERFORM set_config('lucidity.task_lifecycle', 'restore', true);
  -- Parent first satisfies the parent guard; only this deletion batch is revived.
  FOR row_id IN WITH RECURSIVE subtree AS (
    SELECT id, 0 AS depth, ARRAY[id] AS visited FROM tasks WHERE id = root_id
    UNION ALL
    SELECT t.id, s.depth + 1, s.visited || t.id FROM tasks t JOIN subtree s ON t.parent_task_id = s.id
      WHERE t.deletion_batch_id = root.deletion_batch_id AND NOT t.id = ANY(s.visited)
  ) SELECT id FROM subtree ORDER BY depth LOOP
    UPDATE tasks SET deleted_at = NULL, deleted_by = NULL, deletion_batch_id = NULL,
      parent_task_id = CASE WHEN EXISTS (SELECT 1 FROM tasks parent
        WHERE parent.id = tasks.parent_task_id AND parent.project_id IS DISTINCT FROM tasks.project_id)
        THEN NULL ELSE parent_task_id END, updated_at = now() WHERE id = row_id;
    restored := array_append(restored, row_id);
  END LOOP;
  PERFORM set_config('lucidity.task_lifecycle', '', true);
  RETURN restored;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION purge_expired_tasks(batch_size integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE expired uuid[]; count_removed integer;
BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
  SELECT array_agg(id) INTO expired FROM (
    SELECT t.id FROM tasks t WHERE t.deleted_at <= now() - interval '30 days'
      -- Purge leaves first; no dangling parent references between bounded batches.
      AND NOT EXISTS(SELECT 1 FROM tasks child WHERE child.parent_task_id = t.id)
    ORDER BY t.deleted_at, t.id LIMIT greatest(1, least(batch_size, 1000)) FOR UPDATE SKIP LOCKED
  ) candidates;
  IF expired IS NULL THEN RETURN 0; END IF;
  INSERT INTO task_tombstones(task_id, project_id, task_number, deleted_by, deleted_at)
    SELECT id, project_id, task_number, deleted_by, deleted_at FROM tasks WHERE id = ANY(expired)
    ON CONFLICT(task_id) DO NOTHING;
  UPDATE focus_sessions SET task_title = NULL WHERE task_id = ANY(expired);
  UPDATE notifications SET summary = 'Deleted task' WHERE target_type = 'task' AND target_id = ANY(expired);
  UPDATE notifications SET summary = 'Deleted request' WHERE target_type = 'request'
    AND target_id IN (SELECT id FROM requests WHERE task_id = ANY(expired));
  DELETE FROM tasks WHERE id = ANY(expired);
  GET DIAGNOSTICS count_removed = ROW_COUNT;
  RETURN count_removed;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION review_task_capture(uid uuid, tid uuid, action text, writable_projects uuid[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE j capture_jobs; t tasks; destination uuid; number integer; next_revision integer; old_key text;
BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION delete_lucidity_account(owner_id uuid, confirmation text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE account users; identity text; personal_projects uuid[]; personal_tasks uuid[];
  anonymous_id CONSTANT uuid := '00000000-0000-0000-0000-000000000442';
BEGIN
  PERFORM pg_advisory_xact_lock(721439811123);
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
  -- The exclusive barrier serializes all ownership contributors. Do not also
  -- take table locks: an incoming writer opens its relation before its trigger
  -- waits for the barrier, which would invert table and advisory lock order.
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION accept_hosted_journal_proposal(owner_id uuid, proposal_id uuid, chosen jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE proposal proposals; accepted_result_id uuid; task_number integer;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(721439811123);
  PERFORM id FROM users WHERE id = owner_id FOR SHARE;
  IF EXISTS(SELECT 1 FROM journal_storage WHERE user_id = owner_id) THEN
    RAISE EXCEPTION 'Review this suggestion in your private Journal' USING ERRCODE = 'P0450';
  END IF;
  SELECT * INTO proposal FROM proposals p WHERE p.id = proposal_id AND p.user_id = owner_id FOR UPDATE;
  IF NOT FOUND OR proposal.status <> 'pending' THEN RAISE EXCEPTION 'Suggestion already decided or unavailable' USING ERRCODE = 'P0451'; END IF;
  IF proposal.kind = 'task' THEN
    accepted_result_id := proposal.id;
    IF chosen->>'projectId' IS NOT NULL THEN
      UPDATE projects p SET next_task_number = p.next_task_number + 1 WHERE p.id = (chosen->>'projectId')::uuid RETURNING next_task_number - 1 INTO task_number;
    END IF;
    INSERT INTO tasks(id, user_id, title, project_id, due_date, task_number) VALUES(accepted_result_id, owner_id, chosen->>'title', (chosen->>'projectId')::uuid, (chosen->>'dueDate')::timestamp, task_number);
  ELSIF proposal.kind = 'link' THEN
    accepted_result_id := (chosen->>'targetId')::uuid;
    UPDATE journal_observations SET
      project_id = CASE WHEN chosen->>'target' = 'project' THEN accepted_result_id ELSE project_id END,
      task_id = CASE WHEN chosen->>'target' = 'task' THEN accepted_result_id ELSE task_id END,
      updated_at = now()
    WHERE id = proposal.observation_id AND user_id = owner_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Source observation unavailable' USING ERRCODE = 'P0451'; END IF;
  ELSE RAISE EXCEPTION 'Not a Journal suggestion'; END IF;
  UPDATE proposals p SET status = 'accepted', payload = chosen, result_id = accepted_result_id, decided_at = now(), updated_at = now() WHERE p.id = proposal.id RETURNING * INTO proposal;
  RETURN to_jsonb(proposal);
END;
$$;
--> statement-breakpoint
CREATE TRIGGER task_sync_comments_lock BEFORE INSERT OR UPDATE OR DELETE ON comments
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions('shared');
CREATE TRIGGER task_sync_time_sessions_lock BEFORE INSERT OR UPDATE OR DELETE ON time_sessions
  FOR EACH STATEMENT EXECUTE FUNCTION task_sync_lock_permissions('shared');
