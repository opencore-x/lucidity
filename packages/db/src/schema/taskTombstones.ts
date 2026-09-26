import { pgTable, uuid, integer, timestamp, index } from 'drizzle-orm/pg-core';
import { projects } from './projects.js';
import { users } from './users.js';

/** No title, description or comment content survives retention. The UUID is never recycled. */
export const taskTombstones = pgTable('task_tombstones', {
  taskId: uuid('task_id').primaryKey(),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  taskNumber: integer('task_number'),
  deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull(),
  purgedAt: timestamp('purged_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index('task_tombstones_project_idx').on(table.projectId, table.taskNumber)]);
