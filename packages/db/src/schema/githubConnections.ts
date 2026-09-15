import { pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** A data connection, independent of Clerk login identities and email addresses. */
export const githubConnections = pgTable('github_connections', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  // Changes on connect/disconnect so cached data cannot cross GitHub identities.
  connectionId: uuid('connection_id'),
  // Deliberately not unique: each Lucidity user can authorize the same GitHub account.
  githubUserId: varchar('github_user_id', { length: 64 }),
  login: varchar('login', { length: 39 }),
  credentials: text('credentials'),
  pendingStateHash: varchar('pending_state_hash', { length: 64 }),
  pendingVerifier: text('pending_verifier'),
  pendingExpiresAt: timestamp('pending_expires_at', { withTimezone: true }),
});
