import { jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** Per-user snapshots and a database lease shared by all API processes. No OAuth tokens. */
export const githubContributionCache = pgTable('github_contribution_cache', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  externalAccountId: varchar('external_account_id', { length: 255 }).notNull(),
  snapshot: jsonb('snapshot').$type<unknown>(),
  refreshAfter: timestamp('refresh_after', { withTimezone: true }).notNull(),
  leaseId: uuid('lease_id'),
  lastStatus: varchar('last_status', { length: 20 }).notNull().default('ready'),
});
