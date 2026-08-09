import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  timestamp,
  jsonb,
  unique,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import { users } from './users.js';

/**
 * The organization layer. Deliberately shaped like GitHub rather than like Slack
 * or Linear: an org is a *namespace a project can live in*, not a mode the app is
 * in. `projects.organizationId` is nullable and NULL means personal, so every
 * existing project keeps working untouched and there is nothing to backfill —
 * the same trick migration 0009 used with `visibility DEFAULT 'private'`.
 *
 * What must NEVER gain an organization column: the journal tables, the
 * conversation/DM tables, connections, proposals, apiKeys, and Inbox tasks
 * (projectId IS NULL). Those are personal forever. A company adopting Lucidity
 * gets its projects administered; it does not get its employees' diaries. That
 * is a schema fact, not a policy promise, and it should stay one.
 */

/**
 * Four rungs, no RBAC — the same consumer-style call the project view/edit picker
 * already made. `guest` is the contractor: scoped to explicit projects, and must
 * not be able to *discover* the org's other projects, only be denied them.
 */
export const orgRoleEnum = pgEnum('org_role', ['owner', 'admin', 'member', 'guest']);

/** Whether a domain match joins immediately or lands in the approval queue. */
export const orgEnrollmentModeEnum = pgEnum('org_enrollment_mode', ['auto_join', 'request']);

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    // The public identifier, as in lucidity.my/<handle>. Stored canonical
    // (lowercased) and unique across BOTH this table and users.handle — one URL
    // namespace, so an org and a person can never claim the same name. The
    // cross-table half of that is enforced in the API, since a UNIQUE index
    // can't span two tables.
    handle: varchar('handle', { length: 60 }).notNull(),
    avatarUrl: varchar('avatar_url'),
    /** A line about the org, shown on its profile. Not a mission statement. */
    description: varchar('description', { length: 200 }),
    createdBy: uuid('created_by')
      .references(() => users.id)
      .notNull(),
    // The single reusable join link. Rotated by a reset button rather than
    // expiring — Linear's model, and it is one column. This is the route that
    // works for people whose email domain we can't match, which at Neucleosoft
    // is a good chunk of them.
    inviteToken: varchar('invite_token', { length: 64 }).notNull().unique(),
    // Capability -> minimum role, e.g. { "invitations": "member" }. A map rather
    // than a column per capability, so gating something new is a data change.
    settings: jsonb('settings').notNull().default({}),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    // Case-insensitive, for the same impersonation reason users.handle is.
    uniqueIndex('organizations_handle_lower_unique').on(sql`lower(${table.handle})`),
  ],
);

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: orgRoleEnum('role').default('member').notNull(),
    invitedBy: uuid('invited_by').references(() => users.id),
    // Offboarding suspends rather than deletes, so attribution survives and the
    // decision is reversible. Suspended members drop off the seat count.
    suspendedAt: timestamp('suspended_at'),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    unique('organization_members_org_user_unique').on(table.organizationId, table.userId),
  ],
);

export const organizationDomains = pgTable(
  'organization_domains',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    domain: varchar('domain', { length: 253 }).notNull(),
    // Verified by emailing a code to an address at the domain, not by DNS. DNS
    // claiming is a defensive enterprise feature (blocking shadow IT, gating
    // external collaboration) rather than a growth one — deferred until asked.
    verifiedAt: timestamp('verified_at'),
    enrollmentMode: orgEnrollmentModeEnum('enrollment_mode').default('request').notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    // Per-org, not global: two orgs may both list a domain, and the signup
    // discovery screen shows both. Global uniqueness is what domain *claiming*
    // would buy, and that is deliberately not built.
    unique('organization_domains_org_domain_unique').on(table.organizationId, table.domain),
  ],
);

/**
 * Someone who followed a join link, or matched a domain set to 'request', and is
 * waiting on an admin. There is no status column on purpose: accepting creates
 * the membership and deletes the request, declining deletes it. Same call
 * `connections` made, and it keeps "pending" from being a state that can drift
 * out of sync with the membership table.
 */
export const membershipRequests = pgTable(
  'membership_requests',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    // 'link' | 'domain' — how they got here, so an admin can tell a colleague
    // who used the invite link from a stranger who guessed a domain.
    source: varchar('source', { length: 16 }).notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    unique('membership_requests_org_user_unique').on(table.organizationId, table.userId),
  ],
);

/**
 * An invitation to someone who does not have a Lucidity account yet.
 *
 * The gap this closes: `POST /:id/members` needs a user row to point at, so
 * inviting a colleague by email 404'd with "No user with that email" — an org could
 * only add people who had already signed up on their own, which is backwards. At
 * Neucleosoft it's also unworkable, since not everyone has a company address and
 * the domain-match path can't reach a personal one.
 *
 * Separate from `organizationMembers` rather than a status column on it, because a
 * membership row means access and an invitation means none. One table where half
 * the rows are "not really a member" is how an authz query eventually forgets to
 * filter and hands someone a project.
 */
export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    /** Lowercased at the API. Who it was sent to, which may never become a user. */
    email: varchar('email', { length: 320 }).notNull(),
    role: orgRoleEnum('role').notNull().default('member'),
    /** URL-safe secret. The whole address of the invite, so it has to be unguessable. */
    token: varchar('token', { length: 64 }).notNull().unique(),
    /**
     * 30 days, matching Slack. Linear uses 90; a month is long enough that nobody
     * misses it over a holiday and short enough that a leaked mailbox from last year
     * isn't a way in.
     */
    expiresAt: timestamp('expires_at').notNull(),
    invitedBy: uuid('invited_by')
      .references(() => users.id, { onDelete: 'set null' }),
    /** Set on accept, along with the membership it produced. */
    acceptedAt: timestamp('accepted_at'),
    acceptedBy: uuid('accepted_by').references(() => users.id, { onDelete: 'set null' }),
    /**
     * Revoked rather than deleted, so "who invited this person and when" survives
     * someone changing their mind. An archive, not a tombstone.
     */
    revokedAt: timestamp('revoked_at'),
    /**
     * Work waiting for them on first login — Linear's invite-and-assign, which is the
     * best activation mechanic in either product. Transfers onto the membership when
     * they accept. Empty today; the column exists so adding it later isn't a
     * migration under live invitations.
     */
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    // "This org's outstanding invitations", which is the screen it exists for.
    index('invitations_organization_idx').on(table.organizationId),
    // Answering "have I already been invited here" on a second invite attempt.
    index('invitations_email_idx').on(table.email),
  ],
);
