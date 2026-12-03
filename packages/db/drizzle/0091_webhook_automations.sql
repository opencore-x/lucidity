ALTER TYPE "public"."notification_kind" ADD VALUE 'webhook';--> statement-breakpoint
ALTER TYPE "public"."notification_target" ADD VALUE 'automation';--> statement-breakpoint
CREATE TABLE "webhook_automations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"event_type" text NOT NULL,
	"message" text NOT NULL,
	"push" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"encrypted_secret" text,
	"verified_at" timestamp with time zone,
	"last_delivery_at" timestamp with time zone,
	CONSTRAINT "webhook_automations_user_name" UNIQUE("user_id","name")
);
--> statement-breakpoint
CREATE TABLE "webhook_receipts" (
	"automation_id" uuid NOT NULL,
	"delivery_hash" text NOT NULL,
	CONSTRAINT "webhook_receipts_automation_id_delivery_hash_pk" PRIMARY KEY("automation_id","delivery_hash")
);
--> statement-breakpoint
ALTER TABLE "reminder_deliveries" DROP CONSTRAINT "reminder_deliveries_target";--> statement-breakpoint
ALTER TABLE "webhook_automations" ADD CONSTRAINT "webhook_automations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_receipts" ADD CONSTRAINT "webhook_receipts_automation_id_webhook_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."webhook_automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_target" CHECK (("reminder_deliveries"."task_id" IS NOT NULL AND "reminder_deliveries"."followup_id" IS NULL) OR
    ("reminder_deliveries"."task_id" IS NULL AND "reminder_deliveries"."occurrence_id" IS NULL AND num_nonnulls("reminder_deliveries"."followup_id", "reminder_deliveries"."notification_id") = 1));