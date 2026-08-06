import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  timestamp,
  pgEnum,
  unique,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';
import { projects } from './projects.js';
import { milestones } from './milestones.js';

const statusEnum = pgEnum('task_status', [
  'pending',
  'in_progress',
  'completed',
  'blocked',
  'deferred',
]);

export const tasks = pgTable('tasks', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull(),
  projectId: uuid('project_id').references(() => projects.id),
  milestoneId: uuid('milestone_id').references(() => milestones.id, { onDelete: 'set null' }),
  parentTaskId: uuid('parent_task_id').references((): AnyPgColumn => tasks.id),
  // Who is doing the task. `userId` above stays the immutable creator/author and
  // remains the access gate for Inbox tasks; this is the reassignable one.
  assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
  title: varchar('title', { length: 500 }).notNull(),
  description: text('description'),
  status: statusEnum('status').default('pending'),
  priority: integer('priority').notNull().default(500),
  position: integer('position'),
  taskNumber: integer('task_number'),
  dueDate: timestamp('due_date'),
  reminderAt: timestamp('reminder_at'),
  completedAt: timestamp('completed_at'),
  recurringFrequency: varchar('recurring_frequency', { length: 20 }),
  reviewedAt: timestamp('reviewed_at'),
  activeTimerStartedAt: timestamp('active_timer_started_at'),
  totalElapsedSeconds: integer('total_elapsed_seconds').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (table) => [
  unique('tasks_project_id_task_number_unique').on(table.projectId, table.taskNumber),
]);
