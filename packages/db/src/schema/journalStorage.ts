import { pgTable, uuid, varchar, timestamp, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';
/** Private routing metadata is separate from public profile/user DTOs. */
export const journalStorageState = pgTable(
  'journal_storage',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    mode: varchar('mode', { length: 16 }).notNull(),
    migrationId: uuid('migration_id').notNull(),
    vaultReceipt: varchar('vault_receipt', { length: 64 }),
    hostedPurgedAt: timestamp('hosted_purged_at'),
  },
  (table) => [
    check(
      'journal_storage_mode_check',
      sql`${table.mode} in ('migrating', 'private')`,
    ),
  ],
);
