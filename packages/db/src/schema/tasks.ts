import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  timestamp,
  date,
  jsonb,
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
  // Identifiers this task used to answer to, oldest first. Appended when it
  // moves projects, because moving allocates a fresh number in the destination
  // and the old one would otherwise be lost the moment it changes — you can't
  // reconstruct it later. Resolving these back to the task is a separate,
  // mostly-web concern; recording them is not, so it happens now.
  previousIdentifiers: jsonb('previous_identifiers').$type<string[]>().notNull().default([]),
  dueDate: timestamp('due_date'),
  dueDatePrecision: varchar('due_date_precision', { length: 8 }),
  dueTimeZone: varchar('due_time_zone', { length: 100 }),
  captureContext: jsonb('capture_context'),
  captureRevision: integer('capture_revision').notNull().default(0),
  reminderAt: timestamp('reminder_at'),
  reminderUpdatedAt: timestamp('reminder_updated_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
  deletionBatchId: uuid('deletion_batch_id'),
  recurringFrequency: varchar('recurring_frequency', { length: 20 }),
  recurrenceAnchor: date('recurrence_anchor'),
  recurrenceTimeZone: varchar('recurrence_time_zone', { length: 100 }).notNull().default('UTC'),
  recurrenceVersion: integer('recurrence_version').notNull().default(0),
  currentOccurrenceId: uuid('current_occurrence_id'),
  recurringReminder: jsonb('recurring_reminder').$type<{ daysBefore: number; time: string }>(),
  reviewedAt: timestamp('reviewed_at'),
  activeTimerStartedAt: timestamp('active_timer_started_at'),
  totalElapsedSeconds: integer('total_elapsed_seconds').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (table) => [
  unique('tasks_project_id_task_number_unique').on(table.projectId, table.taskNumber),
]);
