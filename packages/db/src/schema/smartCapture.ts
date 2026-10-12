import { pgTable, uuid, varchar, integer, timestamp, jsonb, boolean, index, uniqueIndex, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';
import { organizations } from './organizations.js';
import { tasks } from './tasks.js';

/** Payment is a grant source, never a permission or a privileged user role. */
export const featureGrants = pgTable('feature_grants', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
  feature: varchar('feature', { length: 64 }).notNull(),
  source: varchar('source', { length: 32 }).notNull(),
  monthlyLimit: integer('monthly_limit').notNull(),
  memberLimit: integer('member_limit'),
  grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
  reason: varchar('reason', { length: 500 }).notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).defaultNow().notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  check('feature_grants_subject', sql`(${t.userId} is null) <> (${t.organizationId} is null)`),
  check('feature_grants_limits', sql`${t.monthlyLimit} > 0 and (${t.memberLimit} is null or ${t.memberLimit} > 0)`),
  check('feature_grants_source', sql`${t.source} in ('subscription', 'complimentary', 'sponsored')`),
  check('feature_grants_dates', sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`),
  uniqueIndex('feature_grants_user_active').on(t.userId, t.feature).where(sql`${t.revokedAt} is null and ${t.userId} is not null`),
  uniqueIndex('feature_grants_org_active').on(t.organizationId, t.feature).where(sql`${t.revokedAt} is null and ${t.organizationId} is not null`),
]);

/**
 * Whether someone agreed to their task text going to the hosted AI provider. No row
 * means never asked. `capture_grant_matches` requires `granted`, so every path that
 * transmits (the capture outbox, its worker, quick actions, day planning) stops without it.
 */
export const aiConsents = pgTable('ai_consents', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  granted: boolean('granted').notNull(),
  // The disclosure wording that was on screen, so a material rewrite can ask again.
  disclosureVersion: varchar('disclosure_version', { length: 32 }).notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }).defaultNow().notNull(),
});

/** Durable outbox and usage ledger. Task deletion must not replenish paid allowance. */
export const captureJobs = pgTable('capture_jobs', {
  id: uuid('id').primaryKey(),
  taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
  originalTaskId: uuid('original_task_id').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  grantId: uuid('grant_id').notNull().references(() => featureGrants.id, { onDelete: 'cascade' }),
  version: varchar('version', { length: 40 }).notNull(),
  taskRevision: integer('task_revision').notNull(),
  status: varchar('status', { length: 24 }).notNull().default('pending'),
  availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
  token: uuid('token'),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  charged: boolean('charged').notNull().default(false),
  reservedAt: timestamp('reserved_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  suggestions: jsonb('suggestions'),
  previous: jsonb('previous'),
  appliedRevision: integer('applied_revision'),
  reason: varchar('reason', { length: 64 }),
  metrics: jsonb('metrics'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  uniqueIndex('capture_jobs_task_version').on(t.originalTaskId, t.version),
  index('capture_jobs_pending').on(t.status, t.createdAt),
  index('capture_jobs_allowance').on(t.grantId, t.reservedAt).where(sql`${t.charged}`),
  index('capture_jobs_user').on(t.userId, t.createdAt),
]);

/** Attempts survive refunds/retries so the daily cap cannot be bypassed. */
export const captureAttempts = pgTable('capture_attempts', {
  id: uuid('id').primaryKey(),
  jobId: uuid('job_id').references(() => captureJobs.id, { onDelete: 'set null' }),
  reservedAt: timestamp('reserved_at', { withTimezone: true }).defaultNow().notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
}, t => [index('capture_attempts_reserved').on(t.reservedAt)]);

/** Shared cooldown prevents another replica from draining a failed provider's queue. */
export const captureServiceState = pgTable('capture_service_state', {
  id: varchar('id', { length: 32 }).primaryKey(),
  pausedUntil: timestamp('paused_until', { withTimezone: true }),
  failures: integer('failures').default(0).notNull(),
});
