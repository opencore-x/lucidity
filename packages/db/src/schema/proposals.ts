/**
 * PERSONAL FOREVER. Things Lucid inferred from your journal, waiting on your yes or no.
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
  varchar,
  text,
  jsonb,
  doublePrecision,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';

import { users } from './users.js';
import { journalObservations } from './journal.js';

/**
 * What kind of change is being proposed.
 *
 * Deliberately open-ended: habits (M2 #61) will add a kind here rather than growing a second
 * queue, which is the entire point of #370 — one place where everything Lucid inferred waits
 * to be accepted, so there is one habit to build and one list to trust.
 *
 *   task — something you said you'd do, offered as a task to create
 *   link — an observation that appears to be about a project or task you already have
 *   move — a task sitting in Inbox that looks like it belongs to one of your projects
 */
export const proposalKindEnum = pgEnum('proposal_kind', ['task', 'link', 'move']);

export const proposalStatusEnum = pgEnum('proposal_status', [
  'pending',
  'accepted',
  'rejected',
]);

/**
 * A change Lucid would like to make, waiting on a person to say yes.
 *
 * The rule this table exists to enforce: **nothing inferred becomes real without passing
 * through here.** One wrong silent inference — "you have a walking habit" — costs more than
 * ten it asked about, because it poisons trust in everything else Lucid says, including the
 * weekly review that was fine.
 *
 * `payload` is JSON rather than columns because the kinds genuinely differ: a task proposal
 * carries a title and a due date, a link carries a target id. Typing it per kind in the
 * database would mean a table per kind, and then the queue is no longer one queue.
 *
 * **Rejections are kept, with their reason.** Deleting them would throw away the only signal
 * anyone has about extraction quality, and it's what lets a later extractor be scored against
 * real decisions rather than guesses. It also stops the same rejected proposal being offered
 * again next week, which is its own kind of not-listening.
 */
export const proposals = pgTable(
  'proposals',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    kind: proposalKindEnum('kind').notNull(),
    status: proposalStatusEnum('status').default('pending').notNull(),
    /** One line, in the person's own words where possible — this is what the queue shows. */
    summary: text('summary').notNull(),
    confidence: doublePrecision('confidence').notNull(),
    payload: jsonb('payload').notNull(),
    /**
     * The observation this was inferred from, and through it the exact words. Nullable
     * because a later source (a habit detector reading many days) won't have a single one —
     * but when it exists, the queue can show the sentence that caused this, which is the
     * difference between a proposal someone can judge and one they have to take on faith.
     */
    observationId: uuid('observation_id').references(() => journalObservations.id, {
      onDelete: 'cascade',
    }),
    /**
     * Set when accepted and the change was actually made — the task that got created, the
     * thing that got linked. Keeps the queue auditable: "you accepted this, here's what it
     * did".
     */
    resultId: uuid('result_id'),
    /** Why it was turned down. Free text; the point is to be able to read them later. */
    rejectionReason: text('rejection_reason'),
    /** Which extractor proposed it, so a bad run can be found and thrown away wholesale. */
    source: varchar('source', { length: 32 }).notNull(),
    decidedAt: timestamp('decided_at'),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    // The queue itself: this person's pending proposals, newest first.
    index('proposals_user_status_idx').on(table.userId, table.status),
    // Re-proposing guard — before offering something, check what was already decided about
    // this observation.
    index('proposals_observation_idx').on(table.observationId),
  ],
);
