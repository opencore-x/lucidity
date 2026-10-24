CREATE TABLE "repository_routing_consents" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"granted" boolean NOT NULL,
	"disclosure_version" text NOT NULL,
	"decided_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repository_routing_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"invocation_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"computer_id" uuid NOT NULL,
	"project_id" uuid,
	"event" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fast_ai_usage" DROP CONSTRAINT "fast_ai_usage_source";--> statement-breakpoint
ALTER TABLE "lucid_invocations" ADD COLUMN "routing" jsonb;--> statement-breakpoint
ALTER TABLE "repository_routing_consents" ADD CONSTRAINT "repository_routing_consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_routing_events" ADD CONSTRAINT "repository_routing_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_routing_events" ADD CONSTRAINT "repository_routing_events_invocation_id_lucid_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "public"."lucid_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_routing_events" ADD CONSTRAINT "repository_routing_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "repository_routing_events_scope" ON "repository_routing_events" USING btree ("user_id","computer_id","project_id");--> statement-breakpoint
CREATE INDEX "repository_routing_events_decision" ON "repository_routing_events" USING btree ("decision_id");--> statement-breakpoint
ALTER TABLE "fast_ai_usage" ADD CONSTRAINT "fast_ai_usage_source" CHECK ("fast_ai_usage"."source" in ('command', 'capture', 'day_plan', 'repository_routing'));