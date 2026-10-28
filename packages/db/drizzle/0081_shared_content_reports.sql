ALTER TABLE "message_reports" ADD COLUMN "content_type" text DEFAULT 'message' NOT NULL;--> statement-breakpoint
ALTER TABLE "message_reports" ADD COLUMN "content_id" uuid;