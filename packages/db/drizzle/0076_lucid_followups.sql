CREATE TABLE "lucid_followups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'needs_details' NOT NULL,
	"kind" text DEFAULT 'reminder' NOT NULL,
	"source" jsonb,
	"source_revision" text,
	"text" text,
	"condition" jsonb,
	"scheduled_at" timestamp with time zone,
	"time_zone" text,
	"detail" text NOT NULL,
	"resolved_by" uuid,
	"last_command_id" uuid,
	"last_command_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lucid_followups_state" CHECK ("lucid_followups"."state" IN ('needs_details', 'scheduled', 'delivered', 'resolved', 'cancelled', 'unavailable', 'expired')),
	CONSTRAINT "lucid_followups_kind" CHECK ("lucid_followups"."kind" IN ('reminder', 'draft')),
	CONSTRAINT "lucid_followups_scheduled" CHECK ("lucid_followups"."state" <> 'scheduled' OR ("lucid_followups"."source" IS NOT NULL AND "lucid_followups"."source_revision" IS NOT NULL AND "lucid_followups"."condition" IS NOT NULL AND "lucid_followups"."scheduled_at" IS NOT NULL AND "lucid_followups"."time_zone" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ALTER COLUMN "task_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ADD COLUMN "followup_id" uuid;--> statement-breakpoint
ALTER TABLE "lucid_invocations" ADD COLUMN "has_followup" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lucid_followups" ADD CONSTRAINT "lucid_followups_id_lucid_invocations_id_fk" FOREIGN KEY ("id") REFERENCES "public"."lucid_invocations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lucid_followups" ADD CONSTRAINT "lucid_followups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lucid_followups_due_idx" ON "lucid_followups" USING btree ("state","scheduled_at");--> statement-breakpoint
CREATE INDEX "lucid_followups_owner_idx" ON "lucid_followups" USING btree ("user_id","id");--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_followup_id_lucid_followups_id_fk" FOREIGN KEY ("followup_id") REFERENCES "public"."lucid_followups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_target" CHECK (num_nonnulls("reminder_deliveries"."task_id", "reminder_deliveries"."followup_id") = 1 AND ("reminder_deliveries"."task_id" IS NOT NULL OR ("reminder_deliveries"."occurrence_id" IS NULL AND "reminder_deliveries"."notification_id" IS NULL)));