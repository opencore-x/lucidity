-- Qualifying a local variable with the function name is not a PL/pgSQL block label.
CREATE OR REPLACE FUNCTION accept_hosted_journal_proposal(owner_id uuid, proposal_id uuid, chosen jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE proposal proposals; accepted_result_id uuid; task_number integer;
BEGIN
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
