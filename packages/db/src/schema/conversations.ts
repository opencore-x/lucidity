/**
 * PERSONAL FOREVER. Direct messages between two people.
 *
 * This table must never gain an `organization_id`, and nothing here may be
 * exposed through an org-scoped endpoint. A company adopting Lucidity gets its
 * projects administered; it does not get its people's private data, and that is
 * worth being a schema fact rather than a policy promise. See
 * schema/organizations.ts for the full list and the reasoning.
 */
import {
  pgTable,
  pgEnum,
  uuid,
  timestamp,
  text,
  varchar,
  unique,
  index,
} from 'drizzle-orm/pg-core';

import { users } from './users.js';
import { organizations } from './organizations.js';
import { projects } from './projects.js';
import { tasks } from './tasks.js';

export const senderKindEnum = pgEnum('sender_kind', ['human', 'agent']);

/**
 * A conversation carries no title, type or owner — it's an id, and its participants
 * are rows in `conversation_participants`.
 *
 * v1 only creates 2-participant DMs, but deliberately isn't shaped as userA/userB:
 * that shape makes group threads a migration instead of just more rows, and it makes
 * "find the DM between these two" a query with two orderings to worry about.
 */
/**
 * A DM has no name and no owner; a standup thread has both. `kind` is what tells
 * them apart, and it's what keeps "list my DMs" from returning the standup.
 */
export const conversationKindEnum = pgEnum('conversation_kind', ['dm', 'standup']);

export const conversations = pgTable('conversations', {
  id: uuid('id').primaryKey(),
  kind: conversationKindEnum('kind').notNull().default('dm'),
  /**
   * Null for a DM, whose name is whoever you're talking to. Set for a standup,
   * which is a place rather than a person — and there are several per org, one
   * per team, named for what that team is doing.
   */
  title: varchar('title', { length: 120 }),
  /**
   * The org a standup belongs to. Null for a DM, and it must STAY null for one —
   * a direct message between two people is not the company's, even when both
   * happen to work there. The rule the whole schema turns on (see
   * schema/organizations.ts) is that a company gets its projects administered,
   * not its people's conversations.
   */
  organizationId: uuid('organization_id').references(() => organizations.id, {
    onDelete: 'cascade',
  }),
  createdAt: timestamp('created_at').defaultNow(),
});

export const conversationParticipants = pgTable(
  'conversation_participants',
  {
    id: uuid('id').primaryKey(),
    conversationId: uuid('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    unique('conversation_participants_conversation_user_unique').on(
      table.conversationId,
      table.userId,
    ),
    // "List my conversations" starts here, so it's the hot path.
    index('conversation_participants_user_idx').on(table.userId),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey(),
    conversationId: uuid('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderUserId: uuid('sender_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    // Reuses the harness's sender kinds. v1 writes only 'human'; 'agent' is what a
    // mediated turn will be, and exists now so that doesn't need a migration.
    senderKind: senderKindEnum('sender_kind').default('human').notNull(),
    content: text('content').notNull(),
    replyToId: uuid('reply_to_id'),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    commentId: uuid('comment_id'),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    // Thread fetch and pagination both run (conversation, id) — ids are uuidv7 so
    // they're already time-ordered, which is why pagination keys on id rather than
    // createdAt: two messages in the same millisecond can't swap places between pages.
    index('messages_conversation_id_idx').on(table.conversationId, table.id),
  ],
);

/**
 * Per-recipient delivery/read state — the ticks.
 *
 * A row per (message, recipient) rather than columns on `messages`, even though v1 is
 * DMs only and columns would be simpler. In a DM the two shapes are equivalent; in a
 * group thread "delivered" and "read" stop being single values, and the column version
 * has to be migrated away under live data. This is the cheap version of that decision.
 *
 * The sender gets no row: their own message is trivially read by them, and skipping it
 * keeps "who still hasn't seen this" a straight count of unread rows.
 *
 * Both timestamps are nullable and only ever move forward — null delivered means the
 * recipient's client has never acknowledged it. Read implies delivered; nothing depends
 * on that ordering being enforced, but a reader who sets read without delivered would
 * make delivery counts wrong, so the API sets both.
 */
export const messageReceipts = pgTable(
  'message_receipts',
  {
    id: uuid('id').primaryKey(),
    messageId: uuid('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    deliveredAt: timestamp('delivered_at'),
    readAt: timestamp('read_at'),
  },
  (table) => [
    unique('message_receipts_message_user_unique').on(
      table.messageId,
      table.userId,
    ),
    // Unread badge per user: "my receipts where readAt is null".
    index('message_receipts_user_idx').on(table.userId),
  ],
);

/**
 * Which projects a standup covers.
 *
 * A standup is a TEAM's, not a company's. Neucleosoft has several teams on
 * several projects and they do not all want to read each other's updates — a
 * single org-wide thread is the version of this that everybody mutes in a week.
 *
 * Projects are what defines the team, because that is the grouping that already
 * exists and is already maintained. Nobody has to keep a second list of who is on
 * what.
 */
export const standupProjects = pgTable(
  'standup_projects',
  {
    id: uuid('id').primaryKey(),
    conversationId: uuid('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    projectId: uuid('project_id')
      .references(() => projects.id, { onDelete: 'cascade' })
      .notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    unique('standup_projects_conversation_project_unique').on(
      table.conversationId,
      table.projectId,
    ),
    index('standup_projects_project_idx').on(table.projectId),
  ],
);
