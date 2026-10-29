import { pgTable, uuid, varchar, timestamp, bigint, boolean, index } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** One short-lived capability can update or revoke only its ActivityKit subscription. */
export const codingActivities = pgTable('coding_activities', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  clerkUserId: varchar('clerk_user_id', { length: 256 }).notNull(),
  sessionId: varchar('session_id', { length: 256 }).notNull(),
  computerId: varchar('computer_id', { length: 128 }).notNull(),
  appId: varchar('app_id', { length: 100 }).notNull(),
  environment: varchar('environment', { length: 16 }).notNull(),
  keyHash: varchar('key_hash', { length: 64 }).notNull().unique(),
  pushToken: varchar('push_token', { length: 512 }).unique(),
  revision: bigint('revision', { mode: 'number' }).notNull().default(0),
  disabled: boolean('disabled').notNull().default(false),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('coding_activities_user_idx').on(t.userId)]);
