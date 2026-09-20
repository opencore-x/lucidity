import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  jsonb,
  integer,
  timestamp,
  varchar,
  boolean,
  date,
  primaryKey,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';
import { tasks } from './tasks.js';

export const cardPreferences = pgTable('card_preferences', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  config: jsonb('config').notNull().$type<unknown>(),
  revision: integer('revision').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
/** Kept for the lifetime of the account: an old offline retry must never reapply an edit. */
export const cardSyncReceipts = pgTable(
  'card_sync_receipts',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    operationId: uuid('operation_id').notNull(),
    command: jsonb('command').notNull().$type<unknown>(),
    acknowledgment: jsonb('acknowledgment').notNull().$type<unknown>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.operationId] })]
);
export const habits = pgTable(
  'habits',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 80 }).notNull(),
    goal: varchar('goal', { length: 80 }).notNull().default(''),
    icon: varchar('icon', { length: 24 }).notNull().default('check'),
    color: varchar('color', { length: 16 })
      .notNull()
      .default(
        sql`(ARRAY['green', 'amber', 'berry', 'blue', 'coral', 'teal'])[1 + floor(random() * 6)::int]`
      ),
    archived: boolean('archived').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('habits_user_idx').on(t.userId)]
);
export const habitCheckIns = pgTable(
  'habit_check_ins',
  {
    habitId: uuid('habit_id')
      .notNull()
      .references(() => habits.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.habitId, t.day] })]
);
export const focusSessions = pgTable(
  'focus_sessions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').references(() => tasks.id, {
      onDelete: 'set null',
    }),
    taskTitle: varchar('task_title', { length: 500 }),
    durationSeconds: integer('duration_seconds').notNull(),
    elapsedSeconds: integer('elapsed_seconds').notNull().default(0),
    resumedAt: timestamp('resumed_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    status: varchar('status', { length: 20 }).notNull().default('running'),
    revision: integer('revision').notNull().default(0),
  },
  (t) => [
    uniqueIndex('focus_one_active_per_user')
      .on(t.userId)
      .where(sql`${t.status} in ('running', 'paused')`),
    index('focus_user_started_idx').on(t.userId, t.startedAt),
  ]
);
