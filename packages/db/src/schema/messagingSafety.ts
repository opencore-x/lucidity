import { pgTable, uuid, text, timestamp, unique, check, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';
import { messages } from './conversations.js';

export const userBlocks = pgTable('user_blocks', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  blockedUserId: uuid('blocked_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique('user_blocks_pair').on(t.userId, t.blockedUserId),
  check('user_blocks_no_self', sql`${t.userId} <> ${t.blockedUserId}`),
  index('user_blocks_target_idx').on(t.blockedUserId)]);

export const messageReports = pgTable('message_reports', {
  id: uuid('id').primaryKey(),
  reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
  reportedUserId: uuid('reported_user_id').references(() => users.id, { onDelete: 'set null' }),
  messageId: uuid('message_id').references(() => messages.id, { onDelete: 'set null' }),
  contentType: text('content_type').notNull().default('message'),
  // Profiles use reportedUserId so deletion removes the identity link.
  contentId: uuid('content_id'),
  reason: text('reason').notNull(),
  details: text('details').notNull().default(''),
  evidence: text('evidence').notNull(),
  status: text('status').notNull().default('open'),
  reviewerId: uuid('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
  resolution: text('resolution'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
}, t => [unique('message_reports_reporter_message').on(t.reporterId, t.messageId),
  index('message_reports_queue_idx').on(t.status, t.createdAt),
  check('message_reports_status', sql`${t.status} IN ('open', 'dismissed', 'removed', 'restricted')`)]);

export const messagingRestrictions = pgTable('messaging_restrictions', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  reviewerId: uuid('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
