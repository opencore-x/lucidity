CREATE TABLE "lucid_invocations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"task_id" uuid,
	"comment_id" uuid,
	"conversation_id" uuid,
	"message_id" uuid,
	"source_revision" text NOT NULL,
	"context_hash" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"detail" text NOT NULL,
	"claim_token" uuid,
	"reply_id" uuid NOT NULL,
	"heartbeat_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "lucid_invocations_comment_unique" UNIQUE("comment_id"),
	CONSTRAINT "lucid_invocations_message_unique" UNIQUE("message_id"),
	CONSTRAINT "lucid_invocations_reply_unique" UNIQUE("reply_id"),
	CONSTRAINT "lucid_invocations_source" CHECK ((
    ("lucid_invocations"."task_id" IS NOT NULL AND "lucid_invocations"."comment_id" IS NOT NULL AND "lucid_invocations"."conversation_id" IS NULL AND "lucid_invocations"."message_id" IS NULL)
    OR ("lucid_invocations"."task_id" IS NULL AND "lucid_invocations"."comment_id" IS NULL AND "lucid_invocations"."conversation_id" IS NOT NULL AND "lucid_invocations"."message_id" IS NOT NULL)
  ))
);
--> statement-breakpoint
ALTER TABLE "lucid_invocations" ADD CONSTRAINT "lucid_invocations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lucid_invocations" ADD CONSTRAINT "lucid_invocations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lucid_invocations" ADD CONSTRAINT "lucid_invocations_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lucid_invocations" ADD CONSTRAINT "lucid_invocations_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lucid_invocations" ADD CONSTRAINT "lucid_invocations_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lucid_invocations_pending_idx" ON "lucid_invocations" USING btree ("user_id","status");