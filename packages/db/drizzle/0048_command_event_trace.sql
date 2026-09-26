ALTER TABLE "command_events" ADD COLUMN "turn_id" uuid;--> statement-breakpoint
ALTER TABLE "command_events" ADD COLUMN "step" integer;--> statement-breakpoint
ALTER TABLE "command_events" ADD COLUMN "reply_to" uuid;--> statement-breakpoint
ALTER TABLE "command_events" ADD COLUMN "rule" varchar(64);--> statement-breakpoint
ALTER TABLE "command_events" ADD COLUMN "target" jsonb;--> statement-breakpoint
ALTER TABLE "command_events" ADD COLUMN "context" jsonb;--> statement-breakpoint
ALTER TABLE "command_events" ADD COLUMN "jev" jsonb;--> statement-breakpoint
CREATE INDEX "command_events_turn" ON "command_events" USING btree ("turn_id");