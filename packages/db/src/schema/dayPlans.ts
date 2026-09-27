import { date, integer, jsonb, pgTable, primaryKey, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './users.js';

// No title snapshots: reads must re-check task access, including after a project
// membership is revoked. A missing task retains its place in the historical plan.
export const dayPlans = pgTable('day_plans', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: date('date').notNull(),
  timeZone: varchar('time_zone', { length: 100 }).notNull(),
  revision: integer('revision').notNull(),
  mutationId: uuid('mutation_id').notNull(),
  requestHash: varchar('request_hash', { length: 64 }).notNull(),
  items: jsonb('items').$type<{
    kind: 'task'; taskId: string; occurrenceId: string | null; focus: boolean;
  }[]>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.userId, table.date] })]);
