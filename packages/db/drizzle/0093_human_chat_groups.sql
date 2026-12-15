ALTER TYPE "public"."conversation_kind" ADD VALUE 'group';--> statement-breakpoint
ALTER TABLE "conversation_participants" ADD COLUMN "joined_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "group_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "group_version" integer;