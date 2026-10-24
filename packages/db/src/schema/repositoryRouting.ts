import { pgTable, uuid, text, boolean, timestamp, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core';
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

/** A scoped destination confirmed by its user. Source IDs allow fresh access checks. */
export const repositoryAssociations = pgTable('repository_associations', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  computerId: uuid('computer_id').notNull(),
  scope: text('scope').notNull(),
  kind: text('kind').notNull(),
  repositoryId: text('repository_id').notNull(),
  metadataRevision: text('metadata_revision').notNull(),
  invocationId: uuid('invocation_id').notNull().references(() => lucidInvocations.id, { onDelete: 'cascade' }),
  decisionId: uuid('decision_id').notNull(),
  removedAt: timestamp('removed_at'),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('repository_associations_scope').on(t.userId, t.computerId, t.scope, t.kind)]);

/** Stable issue identities survive task closure/deletion and daemon retries. */
export const repositoryRoutingReviews = pgTable('repository_routing_reviews', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  groupKey: text('group_key').notNull(),
  taskId: uuid('task_id').notNull(),
  eventIds: jsonb('event_ids').$type<string[]>().notNull().default([]),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('repository_routing_reviews_group').on(t.userId, t.groupKey)]);
