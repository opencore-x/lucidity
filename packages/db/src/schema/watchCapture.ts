import { pgTable, uuid, varchar, timestamp, index } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** Session-bound capability for voice capture on one paired computer only. */
export const watchCaptureCredentials = pgTable(
  'watch_capture_credentials',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clerkUserId: varchar('clerk_user_id', { length: 256 }).notNull(),
    sessionId: varchar('session_id', { length: 256 }).notNull(),
    phoneDeviceId: varchar('phone_device_id', { length: 128 }).notNull(),
    computerId: varchar('computer_id', { length: 128 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('watch_capture_credentials_user_idx').on(table.userId)],
);
