ALTER TABLE "tasks" ADD COLUMN "previous_identifiers" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "next_task_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- Start each project's counter above its highest existing task, or the first
-- allocation would collide with numbers already handed out. Only two prior
-- migrations carry DML (0007, 0013); this belongs with the column because the
-- default of 1 is wrong for every project that already has tasks.
UPDATE "projects" p
SET "next_task_number" = COALESCE(
  (SELECT MAX(t."task_number") FROM "tasks" t WHERE t."project_id" = p."id"), 0
) + 1;
