import { pgTable, uuid, text, timestamp, jsonb, integer, index, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';
import { lucidInvocations } from './lucidInvocations.js';

/** One private follow-up per invocation; device deliveries share the reminder outbox. */
export const lucidFollowups = pgTable('lucid_followups', {
  id: uuid('id').primaryKey().references(() => lucidInvocations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull().default(0),
  state: text('state').notNull().default('needs_details'),
  kind: text('kind').notNull().default('reminder'),
  source: jsonb('source'),
  sourceRevision: text('source_revision'),
  text: text('text'),
  condition: jsonb('condition'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  timeZone: text('time_zone'),
  detail: text('detail').notNull(),
  resolvedBy: uuid('resolved_by'),
  lastCommandId: uuid('last_command_id'),
  lastCommandHash: text('last_command_hash'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('lucid_followups_due_idx').on(table.state, table.scheduledAt),
  index('lucid_followups_owner_idx').on(table.userId, table.id),
  check('lucid_followups_state', sql`${table.state} IN ('needs_details', 'scheduled', 'delivered', 'resolved', 'cancelled', 'unavailable', 'expired')`),
  check('lucid_followups_kind', sql`${table.kind} IN ('reminder', 'draft')`),
  check('lucid_followups_scheduled', sql`${table.state} <> 'scheduled' OR (${table.source} IS NOT NULL AND ${table.sourceRevision} IS NOT NULL AND ${table.condition} IS NOT NULL AND ${table.scheduledAt} IS NOT NULL AND ${table.timeZone} IS NOT NULL)`),
]);
