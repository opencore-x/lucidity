CREATE TABLE "task_identifiers" (
	"project_id" uuid NOT NULL,
	"task_number" integer NOT NULL,
	"task_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_identifiers_project_id_task_number_pk" PRIMARY KEY("project_id","task_number")
);
--> statement-breakpoint
ALTER TABLE "task_identifiers" ADD CONSTRAINT "task_identifiers_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_identifiers_task_idx" ON "task_identifiers" USING btree ("task_id");--> statement-breakpoint
INSERT INTO task_identifiers(project_id, task_number, task_id)
  SELECT project_id, task_number, id FROM tasks WHERE project_id IS NOT NULL AND task_number IS NOT NULL;
INSERT INTO task_identifiers(project_id, task_number, task_id)
  SELECT project_id, task_number, task_id FROM task_tombstones WHERE project_id IS NOT NULL AND task_number IS NOT NULL
  ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION prepare_task_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_key text;
BEGIN
  IF NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN RETURN NEW; END IF;
  IF NEW.project_id IS NULL THEN
    NEW.task_number := NULL;
  ELSIF NEW.task_number IS NULL OR NEW.task_number IS NOT DISTINCT FROM OLD.task_number THEN
    UPDATE projects SET next_task_number = next_task_number + 1 WHERE id = NEW.project_id
      RETURNING next_task_number - 1 INTO NEW.task_number;
  END IF;
  -- Actual OLD values prevent a stale client from erasing another move's history.
  NEW.previous_identifiers := OLD.previous_identifiers;
  IF OLD.project_id IS NOT NULL AND OLD.task_number IS NOT NULL THEN
    SELECT key INTO old_key FROM projects WHERE id = OLD.project_id;
    IF old_key IS NOT NULL AND NOT NEW.previous_identifiers ? (old_key || '-' || OLD.task_number) THEN
      NEW.previous_identifiers := NEW.previous_identifiers || jsonb_build_array(old_key || '-' || OLD.task_number);
    END IF;
  END IF;
  IF NEW.milestone_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM milestones WHERE id = NEW.milestone_id AND project_id = NEW.project_id
  ) THEN NEW.milestone_id := NULL; END IF;
  IF NEW.assignee_id IS NOT DISTINCT FROM OLD.assignee_id THEN NEW.assignee_id := NULL; END IF;
  IF NEW.parent_task_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM tasks WHERE id = NEW.parent_task_id AND project_id IS DISTINCT FROM NEW.project_id
  ) THEN NEW.parent_task_id := NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_prepare_transfer BEFORE UPDATE OF project_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION prepare_task_transfer();
--> statement-breakpoint
CREATE FUNCTION reserve_task_identifier() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reserved_for uuid;
BEGIN
  IF NEW.project_id IS NULL OR NEW.task_number IS NULL THEN RETURN NEW; END IF;
  INSERT INTO task_identifiers(project_id, task_number, task_id)
    VALUES(NEW.project_id, NEW.task_number, NEW.id) ON CONFLICT DO NOTHING;
  SELECT task_id INTO reserved_for FROM task_identifiers
    WHERE project_id = NEW.project_id AND task_number = NEW.task_number;
  IF reserved_for <> NEW.id THEN
    RAISE EXCEPTION 'Task number is permanently reserved' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_reserve_identifier AFTER INSERT OR UPDATE OF project_id, task_number ON tasks
  FOR EACH ROW EXECUTE FUNCTION reserve_task_identifier();
--> statement-breakpoint
CREATE FUNCTION transfer_task_children() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE child_id uuid;
BEGIN
  IF NEW.project_id IS NOT DISTINCT FROM OLD.project_id THEN RETURN NEW; END IF;
  -- The descendants, their number allocations, aliases and activity commit with the parent.
  FOR child_id IN SELECT id FROM tasks WHERE parent_task_id = NEW.id AND deleted_at IS NULL
      AND project_id IS NOT DISTINCT FROM OLD.project_id ORDER BY id LOOP
    UPDATE tasks SET project_id = NEW.project_id, task_number = NULL, milestone_id = NULL,
      assignee_id = NULL WHERE id = child_id;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_transfer_children AFTER UPDATE OF project_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION transfer_task_children();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION restore_task(root_id uuid) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE root tasks; row_id uuid; restored uuid[] := ARRAY[]::uuid[];
BEGIN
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
