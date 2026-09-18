import { pgTable, uuid, varchar, timestamp, primaryKey, index } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** Device-local, session-bound capability: create personal Inbox tasks only. */
export const quickCaptureCredentials = pgTable(
  'quick_capture_credentials',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clerkUserId: varchar('clerk_user_id', { length: 256 }).notNull(),
    sessionId: varchar('session_id', { length: 256 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('quick_capture_credentials_user_idx').on(t.userId)]
);

/** Keep receipts after task deletion so retrying never recreates a deleted task. */
export const quickCaptureReceipts = pgTable(
  'quick_capture_receipts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    operationId: uuid('operation_id').notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    taskId: uuid('task_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.operationId] })]
);
