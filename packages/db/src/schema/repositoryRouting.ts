import { pgTable, uuid, text, boolean, timestamp, jsonb, index } from 'drizzle-orm/pg-core';
import { users } from './users.js';
import { projects } from './projects.js';
import { lucidInvocations } from './lucidInvocations.js';

export const repositoryRoutingConsents = pgTable('repository_routing_consents', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  granted: boolean('granted').notNull(),
  disclosureVersion: text('disclosure_version').notNull(),
  decidedAt: timestamp('decided_at').notNull().defaultNow(),
});

export const repositoryRoutingEvents = pgTable('repository_routing_events', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  invocationId: uuid('invocation_id').notNull().references(() => lucidInvocations.id, { onDelete: 'cascade' }),
  decisionId: uuid('decision_id').notNull(),
  computerId: uuid('computer_id').notNull(),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
  event: jsonb('event').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (t) => [index('repository_routing_events_scope').on(t.userId, t.computerId, t.projectId),
  index('repository_routing_events_decision').on(t.decisionId)]);
