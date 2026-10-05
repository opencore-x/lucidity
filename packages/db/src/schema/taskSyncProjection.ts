import {
  pgTable,
  uuid,
  text,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';
import { projects } from './projects.js';
import { tasks } from './tasks.js';
import { milestones } from './milestones.js';
import { taskOccurrences } from './taskOccurrences.js';

// Transactional CDC projections. Only the explicit fields in sync-rules.yaml leave the server.
const contents = () => ({
  payload: jsonb('payload').notNull(),
  audience: jsonb('audience').$type<string[]>().notNull(),
});
export const taskSyncProjects = pgTable('task_sync_projects', {
  id: uuid('id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  ...contents(),
});
export const taskSyncProjectAccess = pgTable(
  'task_sync_project_access',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userAccess: text('user_access').notNull(),
  },
  (table) => [
    uniqueIndex('task_sync_project_access_scope').on(
      table.projectId,
      table.userId,
    ),
  ],
);
export const taskSyncTasks = pgTable('task_sync_tasks', {
  id: uuid('id')
    .primaryKey()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  ...contents(),
});
export const taskSyncMilestones = pgTable(
  'task_sync_milestones',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => milestones.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ...contents(),
  },
  (table) => [index('task_sync_milestones_project').on(table.projectId)],
);
export const taskSyncOccurrences = pgTable(
  'task_sync_occurrences',
  {
    id: uuid('id')
      .primaryKey()
      .references(() => taskOccurrences.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    ...contents(),
  },
  (table) => [index('task_sync_occurrences_task').on(table.taskId)],
);
