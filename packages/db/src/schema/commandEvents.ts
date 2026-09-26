import { pgTable, uuid, varchar, integer, text, timestamp, jsonb, index, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';

/**
 * One row per instruction said to Fast mode or Chat on the Lucid button: what was heard, who read
 * it, what it did, and what happened next (undone, a choice picked, handed to Chat). Read by the
 * Fast mode review automation to find what to improve. Kept for 14 days; the API prunes older rows
 * whenever it writes a new one.
 */
export const commandEvents = pgTable('command_events', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  mode: varchar('mode', { length: 8 }).notNull(),
  heard: varchar('heard', { length: 500 }).notNull(),
  handledBy: varchar('handled_by', { length: 8 }).notNull(),
  did: varchar('did', { length: 32 }),
  reply: varchar('reply', { length: 500 }),
  ms: integer('ms'),
  screen: varchar('screen', { length: 40 }),
  outcome: varchar('outcome', { length: 24 }).notNull(),
  detail: text('detail'),
  /** One spoken or typed sentence: every step it led to, and each answer to a question it asked, shares it. */
  turnId: uuid('turn_id'),
  /** 0 for the sentence itself, then 1, 2 ... for the clauses run after it. */
  step: integer('step'),
  /** The row whose question this one answers ("the first one" after "Which task?"). */
  replyTo: uuid('reply_to'),
  /** What read it: `taskEdit:comment`, `addedTaskWords`, `resolveLocalCommand:open`, `jev`. */
  rule: varchar('rule', { length: 64 }),
  /** What the step acted on: `{ kind, id, title }`. */
  target: jsonb('target'),
  /** What was open when it was said: the task in the sheet, the project or milestone on screen. */
  context: jsonb('context'),
  /** Jev's answers with their confidences, and how long gathering and Jev took. */
  jev: jsonb('jev'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  check('command_events_mode', sql`${t.mode} in ('fast', 'chat')`),
  check('command_events_handled_by', sql`${t.handledBy} in ('phone', 'jev', 'lucid')`),
  index('command_events_user_created').on(t.userId, t.createdAt),
  index('command_events_turn').on(t.turnId),
]);
