import { pgTable, uuid, varchar, timestamp, boolean } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** The current service installation per account. Presence is deliberately separate. */
export const computers = pgTable('computers', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  id: varchar('id', { length: 128 }).notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  keyHash: varchar('key_hash', { length: 64 }),
  /** A managed row with no key is an explicit disconnect, never a fresh claim. */
  setupManaged: boolean('setup_managed').notNull().default(false),
  pairedAt: timestamp('paired_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
