import {
  boolean,
  pgTable,
  pgEnum,
  uuid,
  varchar,
  timestamp,
} from 'drizzle-orm/pg-core';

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
  color: varchar('color', { length: 7 }),
  description: varchar('description'),
  isArchived: boolean('is_archived').default(false),
  aiReviewDepth: aiReviewDepthEnum('ai_review_depth').default('light').notNull(),
  visibility: projectVisibilityEnum('visibility').default('private').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});
