CREATE TYPE "public"."proposal_kind" AS ENUM('task', 'link');--> statement-breakpoint
CREATE TYPE "public"."proposal_status" AS ENUM('pending', 'accepted', 'rejected');--> statement-breakpoint
CREATE TABLE "proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "proposal_kind" NOT NULL,
	"status" "proposal_status" DEFAULT 'pending' NOT NULL,
	"summary" text NOT NULL,
	"confidence" double precision NOT NULL,
	"payload" jsonb NOT NULL,
	"observation_id" uuid,
	"result_id" uuid,
	"rejection_reason" text,
	"source" varchar(32) NOT NULL,
	"decided_at" timestamp,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_observation_id_journal_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."journal_observations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proposals_user_status_idx" ON "proposals" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "proposals_observation_idx" ON "proposals" USING btree ("observation_id");