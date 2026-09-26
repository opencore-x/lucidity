import { pgTable, uuid, varchar, jsonb, timestamp, date, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { tasks } from './tasks.js';
import { users } from './users.js';

/** Task-scoped history, with the task's access rules; never a person's global activity. */
export const taskEvents = pgTable('task_events', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  occurrenceId: uuid('occurrence_id'),
  occurrenceDate: date('occurrence_date'),
  actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
  actorKind: varchar('actor_kind', { length: 20 }).notNull(),
  agentProvider: varchar('agent_provider', { length: 30 }),
  agentModel: varchar('agent_model', { length: 100 }),
  agentClient: varchar('agent_client', { length: 100 }),
  type: varchar('type', { length: 40 }).notNull(),
  changes: jsonb('changes').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (table) => [index('task_events_timeline_idx').on(table.taskId, table.createdAt, table.id)]);
