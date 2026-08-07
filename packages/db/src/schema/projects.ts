import {
  boolean,
  pgTable,
  pgEnum,
  uuid,
  varchar,
  timestamp,
  integer,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { users } from './users.js';
import { organizations } from './organizations.js';

export const aiReviewDepthEnum = pgEnum('ai_review_depth', ['deep', 'light', 'none']);

export const projectVisibilityEnum = pgEnum('project_visibility', ['private', 'shared', 'public']);

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull(),
  // NULL means personal, which is exactly today's behaviour for every existing
  // row — so this needs no backfill. When set, the org is the tenant and
  // userId demotes to creator attribution (see authz.ts).
  organizationId: uuid('organization_id').references(() => organizations.id),
  name: varchar('name', { length: 255 }).notNull(),
  // The human-quotable half of a task identifier: PROC-142. Nullable because
  // every existing project predates it and Inbox has none — a task with no key
  // just shows its bare number, as it always did.
  key: varchar('key', { length: 6 }),
  // The next number to hand out, incremented atomically on allocation. NOT
  // derived from MAX(task_number), which reused a number whenever the highest
  // task moved away or was deleted — so two different tasks could both have been
  // PROJ-5. It also raced: two concurrent creates both read the same MAX.
  // Monotonic means a hole stays a hole, which is what GitHub does and what an
  // identifier people quote out loud has to guarantee.
  nextTaskNumber: integer('next_task_number').notNull().default(1),
  color: varchar('color', { length: 7 }),
  description: varchar('description'),
  isArchived: boolean('is_archived').default(false),
  aiReviewDepth: aiReviewDepthEnum('ai_review_depth').default('light').notNull(),
  visibility: projectVisibilityEnum('visibility').default('private').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (table) => [
  // Unique within the namespace that owns the project: the organization when
  // there is one, otherwise the person. COALESCE works because both columns are
  // uuid and user_id is NOT NULL, so it always resolves to something. Partial
  // (WHERE key IS NOT NULL) so the many existing keyless projects don't collide
  // with each other on NULL.
  uniqueIndex('projects_namespace_key_unique')
    .on(sql`coalesce(${table.organizationId}, ${table.userId})`, sql`upper(${table.key})`)
    .where(sql`${table.key} is not null`),
]);
