import { pgTable, uuid, varchar, bigint, timestamp, index, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';

/** One reservation per provider attempt. Task deletion and retries never erase spend. */
export const fastAiUsage = pgTable('fast_ai_usage', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  source: varchar('source', { length: 24 }).notNull(),
  reservedMicros: bigint('reserved_micros', { mode: 'number' }).notNull(),
  costMicros: bigint('cost_micros', { mode: 'number' }),
  reservedAt: timestamp('reserved_at', { withTimezone: true }).defaultNow().notNull(),
  settledAt: timestamp('settled_at', { withTimezone: true }),
}, t => [
  index('fast_ai_usage_week').on(t.userId, t.reservedAt),
  check('fast_ai_usage_amounts', sql`${t.reservedMicros} > 0 and (${t.costMicros} is null or ${t.costMicros} >= 0)`),
  check('fast_ai_usage_source', sql`${t.source} in ('command', 'capture', 'day_plan', 'repository_routing')`),
]);
