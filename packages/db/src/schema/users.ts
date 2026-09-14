import {
  uuid,
  varchar,
  timestamp,
  pgTable,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    clerkId: varchar('clerk_id'),
    // Retains the previous Clerk identity while existing mobile installs update.
    // Lucidity's UUID remains stable, so tasks, memberships, and computers stay owned.
    legacyClerkId: varchar('legacy_clerk_id'),
    email: varchar('email', { length: 500 }).notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    avatarUrl: varchar('avatar_url'),
    // The public @handle. Nullable on purpose: users predate handles, and a JIT user
    // created on first Clerk login has none to offer — the onboarding gate is what
    // makes them pick one. Stored canonical (lowercased, no '@'); `normalizeHandle`
    // in @lucidity/shared is the only thing that produces that form.
    handle: varchar('handle', { length: 30 }),
    // A one-line public tagline shown under the @handle. Nullable and blank-is-null:
    // `normalizeBio` in @lucidity/shared collapses an all-whitespace value to null so
    // "cleared" and "never set" don't become two states that render differently.
    // Column is wider than BIO_MAX_LENGTH (80) for the same reason `handle` is —
    // relaxing a validator shouldn't need a migration.
    bio: varchar('bio', { length: 200 }),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    // One Lucidity user per Clerk account. Until this existed the only thing stopping
    // two rows for one person was `email` being unique — which held by coincidence,
    // caught the collision on the wrong column, and would have stopped holding the
    // moment anything created a user without an address. `getCurrentUser` races itself
    // on first launch (four concurrent requests, all missing the same lookup), so this
    // is the constraint its `onConflictDoNothing` is actually aiming at.
    //
    // Postgres skips NULLs here too, so the users who predate Clerk are unaffected.
    uniqueIndex('users_clerk_id_unique').on(table.clerkId),
    uniqueIndex('users_legacy_clerk_id_unique').on(table.legacyClerkId),
    // Case-insensitive uniqueness, so @Ankit cannot be claimed alongside @ankit.
    // A plain `.unique()` would compare byte-for-byte and let both exist, which is
    // an impersonation hole rather than a cosmetic bug — hence lower(handle).
    //
    // Postgres skips NULLs in unique indexes, so every handle-less user coexists
    // fine; this constrains only rows that have actually claimed one.
    uniqueIndex('users_handle_lower_unique').on(sql`lower(${table.handle})`),
  ],
);
