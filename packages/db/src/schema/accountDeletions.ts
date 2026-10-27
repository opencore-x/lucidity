import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  integer,
  jsonb,
} from 'drizzle-orm/pg-core';

// No user FK: the receipt and Clerk retry queue must survive deletion of the user.
export const accountDeletions = pgTable('account_deletions', {
  userId: uuid('user_id').primaryKey(),
  identityHash: varchar('identity_hash', { length: 64 }).notNull().unique(),
  legacyIdentityHash: varchar('legacy_identity_hash', { length: 64 }).unique(),
  clerkId: varchar('clerk_id'),
  legacyClerkId: varchar('legacy_clerk_id'),
  providerCleanup: jsonb('provider_cleanup')
    .$type<
      Record<
        string,
        {
          prepared: true;
          clientId?: string;
          tokens: string[];
        }
      >
    >()
    .notNull()
    .default({}),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});
