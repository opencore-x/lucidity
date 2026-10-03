import {
  pgTable,
  uuid,
  varchar,
  text,
  jsonb,
  integer,
  boolean,
  timestamp,
  primaryKey,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';

/** Goals stay personal, even when some of their context belongs to a shared project. */
export const goals = pgTable(
  'goals',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 240 }).notNull(),
    timeframe: jsonb('timeframe')
      .notNull()
      .$type<{
        start: string;
        end: string;
        precision: 'month' | 'quarter' | 'year' | 'custom';
        timeZone: string;
      }>(),
    status: varchar('status', { length: 16 }).notNull().default('active'),
    tracking: boolean('tracking').notNull().default(true),
    reviews: jsonb('reviews')
      .notNull()
      .$type<string[]>()
      .default(['weekly', 'monthly']),
    revision: integer('revision').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('goals_user_idx').on(t.userId)],
);

// No copied titles: every read rechecks access to the referenced source. Notes are
// opaque frontmatter UUIDs; their names, paths and contents remain in the private vault.
export const goalLinks = pgTable(
  'goal_links',
  {
    goalId: uuid('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 }).notNull(),
    referenceId: uuid('reference_id').notNull(),
    source: varchar('source', { length: 8 }).notNull(),
    reason: varchar('reason', { length: 240 }).notNull(),
    state: varchar('state', { length: 12 }).notNull().default('active'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.goalId, t.kind, t.referenceId] })],
);

export const goalChecks = pgTable(
  'goal_checks',
  {
    goalId: uuid('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 40 }).notNull(),
    // Immutable dated snapshot. References are re-authorized before serving the text.
    data: jsonb('data').notNull().$type<unknown>(),
    checkedAt: timestamp('checked_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.goalId, t.key] })],
);

export const goalActions = pgTable(
  'goal_actions',
  {
    id: uuid('id').primaryKey(),
    goalId: uuid('goal_id')
      .notNull()
      .references(() => goals.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 40 }).notNull(),
    title: varchar('title', { length: 100 }).notNull(),
    instruction: text('instruction').notNull(),
    references: jsonb('references')
      .notNull()
      .$type<{ kind: 'task' | 'project' | 'habit' | 'note'; id: string }[]>(),
    // Only draft-note is supported. No generic tool permission or publishing capability.
    status: varchar('status', { length: 16 }).notNull().default('proposed'),
    claimToken: uuid('claim_token'),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    resultNoteId: uuid('result_note_id'),
    resultMarkdown: text('result_markdown'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex('goal_actions_period_unique').on(t.goalId, t.key)],
);
