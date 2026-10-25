ALTER TABLE "lucid_invocations" ADD COLUMN "response" text;--> statement-breakpoint
ALTER TABLE "lucid_invocations" ADD COLUMN "shared_reply_id" uuid;
--> statement-breakpoint
-- Preserve already-published replies as shared history; new replies are private.
UPDATE lucid_invocations i SET response = c.content, shared_reply_id = c.id
FROM comments c WHERE c.id = i.reply_id AND c.user_id = i.user_id AND c.task_id = i.task_id AND c.author_kind = 'agent';
--> statement-breakpoint
UPDATE lucid_invocations i SET response = m.content, shared_reply_id = m.id
FROM messages m WHERE m.id = i.reply_id AND m.sender_user_id = i.user_id AND m.conversation_id = i.conversation_id AND m.sender_kind = 'agent';
