import { boolean, index, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { tasks } from './tasks.js';
import { users } from './users.js';

export const taskAgentRuns = pgTable('task_agent_runs', {
  id: uuid('id').primaryKey(),
  scheduleKey: uuid('schedule_key').notNull().unique(),
  taskId: uuid('task_id').notNull().unique().references(() => tasks.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  computerId: varchar('computer_id', { length: 128 }).notNull(),
  repoId: varchar('repo_id', { length: 255 }).notNull(),
  workerId: uuid('worker_id').notNull(),
  newWorktree: boolean('new_worktree').notNull(),
  runAt: timestamp('run_at', { withTimezone: true }).notNull(),
  status: varchar('status', { length: 16 }).notNull().default('scheduled'),
  // The task can be edited by other participants after the schedule was authorized.
  title: varchar('title', { length: 500 }).notNull(),
  description: text('description'),
}, table => [
  index('task_agent_runs_delivery_idx').on(table.userId, table.computerId, table.status, table.runAt),
]);
