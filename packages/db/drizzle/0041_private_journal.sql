CREATE TABLE journal_storage (
  user_id uuid PRIMARY KEY,
  mode varchar(16) NOT NULL, migration_id uuid NOT NULL, vault_receipt varchar(64), hosted_purged_at timestamp,
  CONSTRAINT journal_storage_user_id_users_id_fk FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT journal_storage_mode_check CHECK(mode IN ('migrating', 'private'))
);
--> statement-breakpoint
CREATE FUNCTION begin_private_journal(owner_id uuid, migration_id uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- Same lock as the legacy-write trigger, including when no state row exists.
  PERFORM id FROM users WHERE id = owner_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account unavailable'; END IF;
  INSERT INTO journal_storage(user_id, mode, migration_id) VALUES(owner_id, 'migrating', migration_id) ON CONFLICT(user_id) DO NOTHING;
END;
$$;
--> statement-breakpoint
-- The row lock also protects against an OLD API process that knows nothing about
-- private Journal. Freeze waits for a statement already writing; later statements
-- acquire the updated row and fail closed. Works with Neon HTTP transactions.
CREATE FUNCTION enforce_hosted_journal_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_id uuid; storage_mode varchar;
BEGIN
  IF TG_OP = 'DELETE' THEN owner_id := OLD.user_id; ELSE owner_id := NEW.user_id; END IF;
  IF TG_TABLE_NAME = 'proposals' THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.observation_id IS NULL AND OLD.source NOT LIKE 'extractor-%' THEN RETURN OLD; END IF;
    ELSE
      IF NEW.observation_id IS NULL AND NEW.source NOT LIKE 'extractor-%' THEN
        IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
        IF OLD.observation_id IS NULL AND OLD.source NOT LIKE 'extractor-%' THEN RETURN NEW; END IF;
      END IF;
    END IF;
  END IF;
  PERFORM id FROM users WHERE id = owner_id FOR SHARE;
  -- Account deletion owns its cascades even if journal_storage has not yet
  -- cascaded. Ordinary writes still fail their user foreign key afterward.
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;
  SELECT mode INTO storage_mode FROM journal_storage WHERE user_id = owner_id;
  IF TG_OP = 'DELETE' AND storage_mode = 'private' AND current_setting('lucidity.journal_purge_owner', true) = owner_id::text THEN RETURN OLD; END IF;
  -- Once cutover is complete, retained originals must not prevent deleting a
  -- public task/project/person. Permit only FK-driven nulling of reference IDs,
  -- never an old client changing content. During export these rows stay frozen.
  IF storage_mode = 'private' AND TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'journal_observations' AND pg_trigger_depth() > 1 THEN
    IF (to_jsonb(NEW) - ARRAY['project_id','task_id','person_user_id']) = (to_jsonb(OLD) - ARRAY['project_id','task_id','person_user_id'])
      AND (NEW.project_id IS NULL OR NEW.project_id IS NOT DISTINCT FROM OLD.project_id)
      AND (NEW.task_id IS NULL OR NEW.task_id IS NOT DISTINCT FROM OLD.task_id)
      AND (NEW.person_user_id IS NULL OR NEW.person_user_id IS NOT DISTINCT FROM OLD.person_user_id)
    THEN RETURN NEW; END IF;
  END IF;
  IF storage_mode IS NOT NULL AND storage_mode <> 'server' THEN
    RAISE EXCEPTION 'Journal has moved to personal storage' USING ERRCODE = 'P0450';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_days_storage BEFORE INSERT OR UPDATE OR DELETE ON journal_days FOR EACH ROW EXECUTE FUNCTION enforce_hosted_journal_write();
CREATE TRIGGER journal_segments_storage BEFORE INSERT OR UPDATE OR DELETE ON journal_segments FOR EACH ROW EXECUTE FUNCTION enforce_hosted_journal_write();
CREATE TRIGGER journal_observations_storage BEFORE INSERT OR UPDATE OR DELETE ON journal_observations FOR EACH ROW EXECUTE FUNCTION enforce_hosted_journal_write();
CREATE TRIGGER journal_extractions_storage BEFORE INSERT OR UPDATE OR DELETE ON journal_segment_extractions FOR EACH ROW EXECUTE FUNCTION enforce_hosted_journal_write();
CREATE TRIGGER journal_proposals_storage BEFORE INSERT OR UPDATE OR DELETE ON proposals FOR EACH ROW EXECUTE FUNCTION enforce_hosted_journal_write();
--> statement-breakpoint
CREATE FUNCTION accept_hosted_journal_proposal(owner_id uuid, proposal_id uuid, chosen jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE proposal proposals; result_id uuid; task_number integer;
BEGIN
  PERFORM id FROM users WHERE id = owner_id FOR SHARE;
  IF EXISTS(SELECT 1 FROM journal_storage WHERE user_id = owner_id) THEN
    RAISE EXCEPTION 'Review this suggestion in your private Journal' USING ERRCODE = 'P0450';
  END IF;
  SELECT * INTO proposal FROM proposals p WHERE p.id = proposal_id AND p.user_id = owner_id FOR UPDATE;
  IF NOT FOUND OR proposal.status <> 'pending' THEN RAISE EXCEPTION 'Suggestion already decided or unavailable' USING ERRCODE = 'P0451'; END IF;
  IF proposal.kind = 'task' THEN
    result_id := proposal.id;
    IF chosen->>'projectId' IS NOT NULL THEN
      UPDATE projects p SET next_task_number = p.next_task_number + 1 WHERE p.id = (chosen->>'projectId')::uuid RETURNING next_task_number - 1 INTO task_number;
    END IF;
    INSERT INTO tasks(id, user_id, title, project_id, due_date, task_number) VALUES(result_id, owner_id, chosen->>'title', (chosen->>'projectId')::uuid, (chosen->>'dueDate')::timestamp, task_number);
  ELSIF proposal.kind = 'link' THEN
    result_id := (chosen->>'targetId')::uuid;
    UPDATE journal_observations SET
      project_id = CASE WHEN chosen->>'target' = 'project' THEN result_id ELSE project_id END,
      task_id = CASE WHEN chosen->>'target' = 'task' THEN result_id ELSE task_id END,
      updated_at = now()
    WHERE id = proposal.observation_id AND user_id = owner_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Source observation unavailable' USING ERRCODE = 'P0451'; END IF;
  ELSE RAISE EXCEPTION 'Not a Journal suggestion'; END IF;
  UPDATE proposals p SET status = 'accepted', payload = chosen, result_id = accept_hosted_journal_proposal.result_id, decided_at = now(), updated_at = now() WHERE p.id = proposal.id RETURNING * INTO proposal;
  RETURN to_jsonb(proposal);
END;
$$;
--> statement-breakpoint
CREATE TABLE journal_task_receipts (
  user_id uuid NOT NULL,
  proposal_id uuid NOT NULL, request_hash varchar(64) NOT NULL, task_id uuid NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT journal_task_receipts_user_id_proposal_id_pk PRIMARY KEY(user_id, proposal_id),
  CONSTRAINT journal_task_receipts_user_id_users_id_fk FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
--> statement-breakpoint
-- One transaction, including numbering and retry receipt; supported by Neon HTTP.
CREATE FUNCTION publish_private_journal_task(owner_id uuid, proposal_id uuid, request_hash varchar, task_title varchar, project_id uuid, due_date timestamp)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE receipt journal_task_receipts; task_number integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(owner_id::text || ':' || proposal_id::text, 450));
  SELECT * INTO receipt FROM journal_task_receipts r WHERE r.user_id = owner_id AND r.proposal_id = publish_private_journal_task.proposal_id;
  IF FOUND THEN
    IF receipt.request_hash <> request_hash THEN RAISE EXCEPTION 'This suggestion was already published with different task fields' USING ERRCODE = 'P0451'; END IF;
    RETURN receipt.task_id;
  END IF;
  IF project_id IS NOT NULL THEN
    UPDATE projects p SET next_task_number = p.next_task_number + 1 WHERE p.id = project_id RETURNING next_task_number - 1 INTO task_number;
    IF NOT FOUND THEN RAISE EXCEPTION 'Project unavailable'; END IF;
  END IF;
  INSERT INTO tasks(id, user_id, title, project_id, due_date, task_number) VALUES(proposal_id, owner_id, task_title, project_id, due_date, task_number);
  INSERT INTO journal_task_receipts(user_id, proposal_id, request_hash, task_id) VALUES(owner_id, proposal_id, request_hash, proposal_id);
  RETURN proposal_id;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION remove_hosted_journal_originals(owner_id uuid, expected_migration uuid, expected_receipt varchar)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE storage journal_storage;
BEGIN
  PERFORM id FROM users WHERE id = owner_id FOR UPDATE;
  SELECT * INTO storage FROM journal_storage WHERE user_id = owner_id FOR UPDATE;
  IF NOT FOUND OR storage.mode <> 'private' OR storage.migration_id <> expected_migration OR storage.vault_receipt IS DISTINCT FROM expected_receipt THEN
    RAISE EXCEPTION 'Verified private Journal receipt required' USING ERRCODE = 'P0451';
  END IF;
  IF storage.hosted_purged_at IS NOT NULL THEN RETURN; END IF;
  PERFORM set_config('lucidity.journal_purge_owner', owner_id::text, true);
  DELETE FROM proposals WHERE user_id = owner_id AND (observation_id IS NOT NULL OR source LIKE 'extractor-%');
  DELETE FROM journal_segment_extractions WHERE user_id = owner_id;
  DELETE FROM journal_observations WHERE user_id = owner_id;
  DELETE FROM journal_segments WHERE user_id = owner_id;
  DELETE FROM journal_days WHERE user_id = owner_id;
  UPDATE journal_storage SET hosted_purged_at = now() WHERE user_id = owner_id;
  PERFORM set_config('lucidity.journal_purge_owner', '', true);
END;
$$;
