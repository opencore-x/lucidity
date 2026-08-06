/**
 * PERSONAL FOREVER. Your own social graph.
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
  unique,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { users } from './users.js';

export const connectionStatusEnum = pgEnum('connection_status', [
  'pending',
  'accepted',
]);

/**
 * A social connection between two users.
 *
 * The row is DIRECTIONAL — requester asked, addressee answered — but the capability
 * it grants once 'accepted' is SYMMETRIC: either side may then open a conversation.
 * That asymmetry between how it's stored and what it means is why almost every query
 * against this table has to check both columns; a lookup that only tests
 * `requesterId = me` silently misses half a user's connections.
 *
 * There is no 'declined' status. Declining deletes the row, so a refusal leaves no
 * permanent record either party can read, and the requester can ask again later
 * without needing a transition out of a dead end.
 */
export const connections = pgTable(
  'connections',
  {
    id: uuid('id').primaryKey(),
    requesterId: uuid('requester_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    addresseeId: uuid('addressee_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    status: connectionStatusEnum('status').default('pending').notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    // Stops A→B twice. Does NOT stop B→A while A→B exists — Postgres can't express
    // "unique on the unordered pair" with a plain constraint, so the API has to reject
    // the reverse duplicate itself. Without that check two users who request each
    // other simultaneously end up with two rows for one relationship, and then
    // accepting one leaves the other dangling as a permanent phantom request.
    unique('connections_requester_addressee_unique').on(
      table.requesterId,
      table.addresseeId,
    ),
    // You cannot connect to yourself. Cheap to enforce here, and this is the kind of
    // thing that otherwise only gets caught after a self-DM appears in someone's list.
    check(
      'connections_no_self',
      sql`${table.requesterId} <> ${table.addresseeId}`,
    ),
  ],
);
