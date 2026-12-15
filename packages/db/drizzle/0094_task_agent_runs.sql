CREATE TABLE "task_agent_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"schedule_key" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"computer_id" varchar(128) NOT NULL,
	"repo_id" varchar(255) NOT NULL,
	"worker_id" uuid NOT NULL,
	"new_worktree" boolean NOT NULL,
	"run_at" timestamp with time zone NOT NULL,
	"status" varchar(16) DEFAULT 'scheduled' NOT NULL,
	"title" varchar(500) NOT NULL,
	"description" text,
	CONSTRAINT "task_agent_runs_schedule_key_unique" UNIQUE("schedule_key"),
	CONSTRAINT "task_agent_runs_task_id_unique" UNIQUE("task_id")
);
--> statement-breakpoint
ALTER TABLE "task_agent_runs" ADD CONSTRAINT "task_agent_runs_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_agent_runs" ADD CONSTRAINT "task_agent_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "task_agent_runs_delivery_idx" ON "task_agent_runs" USING btree ("user_id","computer_id","status","run_at");