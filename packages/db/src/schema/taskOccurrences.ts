import { pgTable, uuid, integer, date, varchar, timestamp, unique, index } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { tasks } from './tasks.js';

export const taskOccurrences = pgTable('task_occurrences', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  taskId: uuid('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  ordinal: integer('ordinal').notNull(),
  scheduledDate: date('scheduled_date').notNull(),
  dueDate: date('due_date').notNull(),
  state: varchar('state', { length: 16 }).notNull().default('pending'),
  reminderAt: timestamp('reminder_at', { withTimezone: true }),
  oneTimeReminderAt: timestamp('one_time_reminder_at', { withTimezone: true }),
  reminderUpdatedAt: timestamp('reminder_updated_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique('task_occurrences_identity').on(table.taskId, table.version, table.ordinal),
  index('task_occurrences_history_idx').on(table.taskId, table.scheduledDate, table.id),
  index('task_occurrences_reminder_idx').on(table.reminderAt),
]);
