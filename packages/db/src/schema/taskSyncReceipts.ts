import { pgTable, uuid, varchar, timestamp, primaryKey } from 'drizzle-orm/pg-core';
import { users } from './users.js';

// Retain IDs for the account lifetime: an offline device may return months later.
// Receipts contain no task content, so replay cannot disclose a revoked task.
export const taskSyncReceipts = pgTable('task_sync_receipts', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  operationId: uuid('operation_id').notNull(),
  requestHash: varchar('request_hash', { length: 64 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.userId, table.operationId] })]);
