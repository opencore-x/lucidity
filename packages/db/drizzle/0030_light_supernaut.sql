CREATE TABLE "standup_projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "standup_projects_conversation_project_unique" UNIQUE("conversation_id","project_id")
);
--> statement-breakpoint
ALTER TABLE "standup_projects" ADD CONSTRAINT "standup_projects_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "standup_projects" ADD CONSTRAINT "standup_projects_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "standup_projects_project_idx" ON "standup_projects" USING btree ("project_id");