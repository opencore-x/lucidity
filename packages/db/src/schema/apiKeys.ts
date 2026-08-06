/**
 * PERSONAL FOREVER. A user's own credential for the CLI, daemon and MCP server.
 *
 * This table must never gain an `organization_id`, and nothing here may be
 * exposed through an org-scoped endpoint. A company adopting Lucidity gets its
 * projects administered; it does not get its people's private data, and that is
 * worth being a schema fact rather than a policy promise. See
 * schema/organizations.ts for the full list and the reasoning.
 */
import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id)
      .notNull()
      .unique(),
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    keyPrefix: varchar('key_prefix', { length: 16 }).notNull(),
    createdAt: timestamp('created_at').defaultNow(),
    lastUsedAt: timestamp('last_used_at'),
  },
  (table) => [index('api_keys_key_hash_idx').on(table.keyHash)],
);
