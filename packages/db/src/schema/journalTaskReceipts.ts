import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';
/** Only an action id, fingerprint and public task id; no Journal quote or proposal text. */
export const journalTaskReceipts = pgTable(
  'journal_task_receipts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    proposalId: uuid('proposal_id').notNull(),
    requestHash: varchar('request_hash', { length: 64 }).notNull(),
    taskId: uuid('task_id').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.proposalId] })],
);
