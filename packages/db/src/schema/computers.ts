import { pgTable, uuid, varchar, timestamp } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** The current service installation per account. Presence is deliberately separate. */
export const computers = pgTable('computers', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  id: varchar('id', { length: 128 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  pairedAt: timestamp('paired_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
