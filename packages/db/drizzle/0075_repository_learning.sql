CREATE TABLE "repository_associations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"computer_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"kind" text NOT NULL,
	"repository_id" text NOT NULL,
	"metadata_revision" text NOT NULL,
	"invocation_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"removed_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repository_routing_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"group_key" text NOT NULL,
	"task_id" uuid NOT NULL,
	"event_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "repository_associations" ADD CONSTRAINT "repository_associations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_associations" ADD CONSTRAINT "repository_associations_invocation_id_lucid_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "public"."lucid_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repository_routing_reviews" ADD CONSTRAINT "repository_routing_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "repository_associations_scope" ON "repository_associations" USING btree ("user_id","computer_id","scope","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "repository_routing_reviews_group" ON "repository_routing_reviews" USING btree ("user_id","group_key");