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
    email: varchar('email', { length: 500 }).notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    avatarUrl: varchar('avatar_url'),
    // The public @handle. Nullable on purpose: users predate handles, and a JIT user
    // created on first Clerk login has none to offer — the onboarding gate is what
    // makes them pick one. Stored canonical (lowercased, no '@'); `normalizeHandle`
    // in @lucidity/shared is the only thing that produces that form.
    handle: varchar('handle', { length: 30 }),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    // Case-insensitive uniqueness, so @Ankit cannot be claimed alongside @ankit.
    // A plain `.unique()` would compare byte-for-byte and let both exist, which is
    // an impersonation hole rather than a cosmetic bug — hence lower(handle).
    //
    // Postgres skips NULLs in unique indexes, so every handle-less user coexists
    // fine; this constrains only rows that have actually claimed one.
    uniqueIndex('users_handle_lower_unique').on(sql`lower(${table.handle})`),
  ],
);
