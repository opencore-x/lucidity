import {
  pgTable,
  pgEnum,
  uuid,
  integer,
  boolean,
  varchar,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';

import { tasks } from './tasks.js';
import { projects } from './projects.js';
import { organizations } from './organizations.js';

/**
 * The kinds of request this table can carry. One today; the point of the enum is
 * that "IT request" or "leave request" is a new value plus a field list, not a
 * new screen and not a second inbox.
 */
export const requestKindEnum = pgEnum('request_kind', ['procurement']);

/**
 * The extra fields a request carries on top of the task that IS it.
 *
 * A ticket is a row in the org's Procurement project — it gets the identifier
 * (PROC-142), the assignee, the comment thread, the statuses and the search from
 * `tasks` for free, and it shows up in exactly the same notification feed as
 * everything else. Building a parallel ticketing entity would have meant two
 * inboxes and two notification paths to keep in step forever.
 *
 * What's here is only what a task genuinely doesn't have. `title` is what was
 * asked for, `dueDate` is when it's needed by, `assigneeId` is who's buying it,
 * `status` is where it's got to — none of those are repeated below.
 *
 * A satellite table rather than four nullable columns on `tasks` because they'd
 * be null for 99.99% of rows, and because this is the list that grows: a vendor,
 * a quoted cost, a PO number, a received-on date are all obviously coming, and
 * they should land here rather than widening the table every screen reads.
 */
export const requests = pgTable('requests', {
  id: uuid('id').primaryKey(),
  // One request per task, and the request dies with it — the task is the record,
  // this is an attachment to it.
  taskId: uuid('task_id')
    .references(() => tasks.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  // Denormalised from the task's project so the org's queue is one indexed read
  // rather than a join through projects. Requests are org-only: there is no
  // personal procurement, and an org is what gives a ticket its audience.
  organizationId: uuid('organization_id')
    .references(() => organizations.id, { onDelete: 'cascade' })
    .notNull(),
  kind: requestKindEnum('kind').notNull().default('procurement'),
  /** How many. Null when it isn't a countable thing ("a courier for Tuesday"). */
  quantity: integer('quantity'),
  /**
   * Which project this is FOR — "an LED bulb for K32C" — as opposed to the
   * Procurement project the ticket itself lives in. Nullable because plenty of
   * requests are for the office rather than for a job.
   *
   * Not cascade-deleted: losing the project the request was for must not delete
   * the record that someone spent money.
   */
  forProjectId: uuid('for_project_id').references(() => projects.id, {
    onDelete: 'set null',
  }),
  /**
   * Org-visible is the default and the whole point — the complaint being fixed is
   * that nobody could see what had been asked for or what happened to it. Private
   * exists for the cases that genuinely need it and has to be chosen.
   */
  isPrivate: boolean('is_private').notNull().default(false),
  /** Free text for whatever the fields didn't capture — a link, a part number. */
  notes: varchar('notes', { length: 2000 }),
  /**
   * When the sweep last nagged about this one.
   *
   * Without it a daily sweep nags every day forever, which is how a feed teaches
   * people to ignore it. Cleared whenever the request actually moves, so a ticket
   * that goes quiet again is allowed to nag again — the point is stalling, not
   * age.
   */
  staleNotifiedAt: timestamp('stale_notified_at'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (table) => [
  // "The org's queue, newest first" is the screen this table exists for, and ids
  // are uuidv7 so they're already time-ordered — no separate createdAt sort.
  index('requests_organization_id_idx').on(table.organizationId, table.id),
]);
