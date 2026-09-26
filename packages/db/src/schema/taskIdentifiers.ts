import { pgTable, uuid, integer, timestamp, primaryKey, index } from 'drizzle-orm/pg-core';
import { projects } from './projects.js';

/** Namespace-aware, permanent number reservation. Survives task content removal. */
export const taskIdentifiers = pgTable('task_identifiers', {
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  taskNumber: integer('task_number').notNull(),
  taskId: uuid('task_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.projectId, table.taskNumber] }),
  index('task_identifiers_task_idx').on(table.taskId),
]);
