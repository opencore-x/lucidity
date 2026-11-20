CREATE TABLE "repository_destinations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"computer_id" text NOT NULL,
	"repo_id" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repository_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"destination_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"prompt" text NOT NULL,
	"digest" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"target" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repository_requests_status" CHECK ("repository_requests"."status" IN ('pending', 'approved', 'queued', 'delivered', 'declined', 'cancelled', 'unavailable')),
	CONSTRAINT "repository_requests_approval" CHECK ("repository_requests"."status" NOT IN ('approved', 'queued', 'delivered') OR "repository_requests"."target" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "repository_destinations" ADD CONSTRAINT "repository_destinations_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_destinations" ADD CONSTRAINT "repository_destinations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_requests" ADD CONSTRAINT "repository_requests_destination_id_repository_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."repository_destinations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_requests" ADD CONSTRAINT "repository_requests_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_requests" ADD CONSTRAINT "repository_requests_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "repository_destinations_scope" ON "repository_destinations" USING btree ("owner_id","project_id","computer_id","repo_id");--> statement-breakpoint
CREATE INDEX "repository_requests_recipient" ON "repository_requests" USING btree ("recipient_id","status");--> statement-breakpoint
CREATE INDEX "repository_requests_sender" ON "repository_requests" USING btree ("sender_id","created_at");