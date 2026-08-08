CREATE TYPE "public"."request_kind" AS ENUM('procurement');--> statement-breakpoint
CREATE TABLE "requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "request_kind" DEFAULT 'procurement' NOT NULL,
	"quantity" integer,
	"for_project_id" uuid,
	"is_private" boolean DEFAULT false NOT NULL,
	"notes" varchar(2000),
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "requests_task_id_unique" UNIQUE("task_id")
);
--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "requests" ADD CONSTRAINT "requests_for_project_id_projects_id_fk" FOREIGN KEY ("for_project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "requests_organization_id_idx" ON "requests" USING btree ("organization_id","id");