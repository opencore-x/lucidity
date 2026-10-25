import { pgTable, uuid, text, timestamp, unique, index, check, jsonb, boolean } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';
import { tasks } from './tasks.js';
import { conversations } from './conversations.js';

export const lucidInvocations = pgTable('lucid_invocations', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'cascade' }),
  // Keep source identities after deletion to prevent replay and retain reply attribution.
  commentId: uuid('comment_id'),
  conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'cascade' }),
  messageId: uuid('message_id'),
  sourceRevision: text('source_revision').notNull(),
  contextHash: text('context_hash'),
  status: text('status').$type<'queued' | 'running' | 'completed' | 'stopped' | 'failed' | 'invalidated'>().notNull().default('queued'),
  detail: text('detail').notNull(),
  claimToken: uuid('claim_token'),
  replyId: uuid('reply_id').notNull(),
  response: text('response'),
  sharedReplyId: uuid('shared_reply_id'),
  heartbeatAt: timestamp('heartbeat_at'),
  routing: jsonb('routing'),
  hasFollowup: boolean('has_followup').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (table) => [
  unique('lucid_invocations_comment_unique').on(table.commentId),
  unique('lucid_invocations_message_unique').on(table.messageId),
  unique('lucid_invocations_reply_unique').on(table.replyId),
  index('lucid_invocations_pending_idx').on(table.userId, table.status),
  check('lucid_invocations_source', sql`(
    (${table.taskId} IS NOT NULL AND ${table.commentId} IS NOT NULL AND ${table.conversationId} IS NULL AND ${table.messageId} IS NULL)
    OR (${table.taskId} IS NULL AND ${table.commentId} IS NULL AND ${table.conversationId} IS NOT NULL AND ${table.messageId} IS NOT NULL)
  )`),
]);
