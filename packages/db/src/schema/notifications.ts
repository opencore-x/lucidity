/**
 * PERSONAL. One row per recipient, and the recipient is the only one who ever
 * reads it.
 *
 * This must never gain an `organization_id` or be exposed through an org-scoped
 * endpoint. A feed of everything that happened to you is a record of what you
 * work on and who you work with — a company adopting Lucidity gets its projects
 * administered, not its people's activity readable by an admin. Same rule as the
 * journal and the proposals queue; see schema/organizations.ts.
 */
import {
  pgTable,
  pgEnum,
  uuid,
  text,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { users } from './users.js';

/**
 * What happened. Open-ended on purpose: a new event is a value here plus a
 * producer, not a second feed. Four feeds is four things to ignore.
 *
 *   assigned  — someone put you on a task or a request
 *   commented — someone wrote on something you own or are doing
 *   stale     — something you're holding has sat still too long
 *   digest    — Lucid's morning summary of what it did overnight
 */
export const notificationKindEnum = pgEnum('notification_kind', [
  'assigned',
  'commented',
  'stale',
  'digest',
  'mentioned',
  'webhook',
]);

/** What tapping the row should open. */
export const notificationTargetEnum = pgEnum('notification_target', [
  'task',
  'request',
  'organization',
  'proposal',
  'automation',
]);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    kind: notificationKindEnum('kind').notNull(),
    /**
     * One line, already written. Composed by the producer rather than assembled
     * on the client from ids, so the feed reads the same everywhere and a row
     * still makes sense after the thing it describes has changed underneath.
     */
    summary: text('summary').notNull(),
    targetType: notificationTargetEnum('target_type').notNull(),
    /**
     * Not a foreign key. A notification about a deleted task should still be
     * readable — "Ankit assigned you PROC-12" is true whether or not the row
     * survives, and cascading it away rewrites history to make the feed tidy.
     * The client handles a dead target by saying so.
     */
    targetId: uuid('target_id').notNull(),
    // Retain the anchor after deletion so clients can explain an unavailable comment.
    commentId: uuid('comment_id'),
    /**
     * Who did it. Null when it was Lucid, which is also how the row knows to
     * show the mark instead of an avatar.
     */
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    /** Nullable and only ever moves forward, same discipline as message_receipts. */
    readAt: timestamp('read_at'),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    // The feed: this person's rows, newest first. Ids are uuidv7, so they're
    // already time-ordered and there's no separate createdAt sort.
    index('notifications_user_idx').on(table.userId, table.id),
    // The badge, which runs on every app foreground and has to be cheap.
    index('notifications_unread_idx')
      .on(table.userId)
      .where(sql`${table.readAt} is null`),
  ],
);
