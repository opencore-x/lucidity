import {
  pgTable,
  pgEnum,
  uuid,
  text,
  varchar,
  timestamp,
  boolean,
  unique,
} from 'drizzle-orm/pg-core';
import { users } from './users.js';
import { tasks } from './tasks.js';

export const commentSourceEnum = pgEnum('comment_source', ['user', 'claude']);

/**
 * Who wrote a comment: a person, or Lucid acting on their behalf.
 *
 * A NEW enum rather than widening `comment_source` in place — drizzle-kit #4944 tries to
 * drop and recreate an edited pgEnum and fails. `source` stays for back-compat (the web
 * task panel still reads it) but is legacy: `author_kind` is the one to branch on, and
 * both are now derived server-side from how the caller authenticated.
 */
export const authorKindEnum = pgEnum('author_kind', ['human', 'agent']);
export const commentAgentProviderEnum = pgEnum('comment_agent_provider', ['claude', 'codex']);

export const comments = pgTable('comments', {
  id: uuid('id').primaryKey(),
  taskId: uuid('task_id')
    .references(() => tasks.id, { onDelete: 'cascade' })
    .notNull(),
  userId: uuid('user_id')
    .references(() => users.id)
    .notNull(),
  content: text('content').notNull(),
  // Retain the link if the original is deleted; reads still require source access.
  replyToId: uuid('reply_to_id'),
  source: commentSourceEnum('source').default('user').notNull(),
  authorKind: authorKindEnum('author_kind').default('human').notNull(),
  // Unknown for historical AI comments: source='claude' was also used by Codex.
  agentProvider: commentAgentProviderEnum('agent_provider'),
  agentModel: varchar('agent_model', { length: 100 }),
  agentClient: varchar('agent_client', { length: 100 }),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

/** A recipient is notified once per comment, including edits that remove and re-add a mention. */
export const commentMentions = pgTable('comment_mentions', {
  id: uuid('id').primaryKey(),
  commentId: uuid('comment_id').notNull().references(() => comments.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  handle: varchar('handle', { length: 30 }).notNull(),
  active: boolean('active').notNull().default(true),
}, (table) => [unique('comment_mentions_comment_user_unique').on(table.commentId, table.userId)]);
