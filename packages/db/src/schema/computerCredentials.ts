import { pgTable, uuid, varchar, timestamp, index, boolean } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** Personal credentials. Never organization-owned; independent of the legacy API key. */
export const computerCredentials = pgTable(
  'computer_credentials',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull().unique(),
    desktop: boolean('desktop').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (table) => [index('computer_credentials_user_idx').on(table.userId)],
);

/** Short-lived authorization requests. Neither browser nor database receives a raw key. */
export const computerPairings = pgTable(
  'computer_pairings',
  {
    id: uuid('id').primaryKey(),
    code: varchar('code', { length: 24 }).notNull().unique(),
    secretHash: varchar('secret_hash', { length: 64 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    name: varchar('name', { length: 120 }).notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    desktop: boolean('desktop').notNull().default(false),
    setupComputerId: varchar('setup_computer_id', { length: 128 }),
    setupAccountId: uuid('setup_account_id'),
    status: varchar('status', { length: 12 }).notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('computer_pairings_expiry_idx').on(table.expiresAt)],
);
