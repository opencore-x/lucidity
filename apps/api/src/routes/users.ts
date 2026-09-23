import { Hono } from 'hono';
import {
  users,
  projects,
  projectMembers,
  eq,
  and,
  or,
  sql,
  inArray,
  isNotNull,
  organizations,
  organizationMembers,
  ne,
  isNull,
} from '@lucidity/db';
import {
  HandleSchema,
  ClaimHandleSchema,
  UpdateProfileSchema,
  type ProjectAccess,
  type SharedProject,
} from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { handleTaken } from './organizations.js';
import { accessibleProjectIds, resolveProjectAccessLevels } from '../lib/authz.js';
import { consumeRateLimit, rateLimitRetryAfter } from '../lib/rateLimit.js';

const router = new Hono();

// Handle lookups are a user-enumeration surface, so they're metered per caller.
// Generous enough that the onboarding picker can check on every debounced keystroke
// without tripping, tight enough that walking the namespace isn't worth it.
const LOOKUP_LIMIT = 60;
const LOOKUP_WINDOW_MS = 60_000;

/** Match on lower(handle) so the predicate is shaped like the unique index
 *  (`users_handle_lower_unique`), which the planner can only use if it matches. Also
 *  means a non-canonical stored value would still be found rather than going invisible. */
const handleMatches = (handle: string) =>
  sql`lower(${users.handle}) = ${handle}`;

/** Postgres unique-violation. The pre-flight availability check has an unavoidable
 *  TOCTOU window — two people can both see a handle as free and both try to claim it —
 *  so the index is the real arbiter and this is how we recognise losing that race. */
function isUniqueViolation(e: unknown): boolean {
  const err = e as {
    code?: string;
    message?: string;
    cause?: { code?: string };
  };
  return (
    err?.code === '23505' ||
    err?.cause?.code === '23505' ||
    /duplicate key value violates unique constraint/i.test(err?.message ?? '')
  );
}

// Get current authenticated user. Includes `handle` (null until claimed) — the
// onboarding gate reads it from here to decide whether to block the app.
router.get('/me', async (c) => {
  const user = await getCurrentUser(c);
  return c.json(user);
});

// GET /api/users/handle-available?handle=ankit
// Availability for the onboarding + rename pickers. Echoes the canonical form it
// judged, so a client that sent "@Ankit" can show what they'd actually get.
router.get('/handle-available', async (c) => {
  const user = await getCurrentUser(c);

  const key = `handle-available:${user.id}`;
  if (!consumeRateLimit(key, LOOKUP_LIMIT, LOOKUP_WINDOW_MS)) {
    return c.json({ error: 'Too many requests' }, 429, {
      'Retry-After': String(rateLimitRetryAfter(key)),
    });
  }

  const parsed = HandleSchema.safeParse(c.req.query('handle') ?? '');
  if (!parsed.success) {
    // A malformed or reserved handle is "not available, and here's why" rather than a
    // 400: the picker renders the message inline as the user types, and an error status
    // would make every intermediate keystroke look like a failed request.
    return c.json({
      available: false,
      reason: parsed.error.issues[0]?.message ?? 'Invalid handle',
    });
  }

  const handle = parsed.data;
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(handleMatches(handle));

  // Organizations share this namespace, so a name one holds is not available —
  // otherwise the picker says "available" and the claim then 409s.
  const [orgHolder] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(sql`lower(${organizations.handle}) = ${handle}`);

  // Your own handle reads as available, so the rename picker doesn't tell you your
  // current handle is taken by you.
  const available = (!existing || existing.id === user.id) && !orgHolder;
  return c.json({ available, handle });
});

// GET /api/users/by-handle/:handle
// SAFE PUBLIC PROJECTION ONLY. Never widen this select to `users` or spread the row —
// email and clerkId must not reach someone who merely knows a handle. The failure mode
// is a field nobody notices, so the explicit column list is the guard.
router.get('/by-handle/:handle', async (c) => {
  const caller = await getCurrentUser(c);

  const key = `by-handle:${caller.id}`;
  if (!consumeRateLimit(key, LOOKUP_LIMIT, LOOKUP_WINDOW_MS)) {
    return c.json({ error: 'Too many requests' }, 429, {
      'Retry-After': String(rateLimitRetryAfter(key)),
    });
  }

  const parsed = HandleSchema.safeParse(c.req.param('handle'));
  // Don't distinguish "malformed" from "nobody has it" — both 404. A distinct status
  // for a reserved-but-unclaimable handle would confirm which handles are reserved,
  // which is free information for no benefit.
  if (!parsed.success) return c.json({ error: 'User not found' }, 404);

  const [found] = await db
    .select({
      id: users.id,
      handle: users.handle,
      name: users.name,
      avatarUrl: users.avatarUrl,
      bio: users.bio,
    })
    .from(users)
    .where(handleMatches(parsed.data));

  if (!found) return c.json({ error: 'User not found' }, 404);
  return c.json(found);
});

/**
 * GET /api/users/by-handle/:handle/organizations — which orgs they're in.
 *
 * Organization affiliations are private. The profile owner can see their own
 * active affiliations; another viewer sees only organizations they also belong
 * to. Connections, shared projects, and knowing a handle do not widen this list.
 * Guest affiliations and suspended memberships are never listed.
 */
router.get('/by-handle/:handle/organizations', async (c) => {
  const caller = await getCurrentUser(c);

  const parsed = HandleSchema.safeParse(c.req.param('handle'));
  if (!parsed.success) return c.json({ error: 'User not found' }, 404);

  const [other] = await db
    .select({ id: users.id })
    .from(users)
    .where(handleMatches(parsed.data));
  if (!other) return c.json({ error: 'User not found' }, 404);

  const viewerOrganizations = db
    .select({ organizationId: organizationMembers.organizationId })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.userId, caller.id),
        isNull(organizationMembers.suspendedAt),
      ),
    );

  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      handle: organizations.handle,
      avatarUrl: organizations.avatarUrl,
      role: organizationMembers.role,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
    .where(
      and(
        eq(organizationMembers.userId, other.id),
        isNull(organizationMembers.suspendedAt),
        ne(organizationMembers.role, 'guest'),
        other.id === caller.id
          ? undefined
          : inArray(organizationMembers.organizationId, viewerOrganizations),
      ),
    )
    .orderBy(organizations.name);

  return c.json(rows);
});

// GET /api/users/by-handle/:handle/shared-projects
// The "Shared with you" section of a profile: projects both the caller and the person
// being viewed can reach.
//
// Not a leak, and it's worth being explicit about why: every row returned is a project
// the CALLER already has access to. The other person's presence is only ever used to
// filter that list down, never to widen it, so this can't tell you about work you
// couldn't already open. `access` is the caller's own — see SharedProjectSchema for
// why showing theirs would be both a leak and the less useful fact.
//
// "Has access" means owner or member, i.e. an explicit relationship. A `public`
// project is technically readable by everyone, but listing it here would say "you two
// share this" about a project neither was invited to, which is noise.
router.get('/by-handle/:handle/shared-projects', async (c) => {
  const caller = await getCurrentUser(c);

  const parsed = HandleSchema.safeParse(c.req.param('handle'));
  if (!parsed.success) return c.json({ error: 'User not found' }, 404);

  const [other] = await db
    .select({ id: users.id })
    .from(users)
    .where(handleMatches(parsed.data));

  if (!other) return c.json({ error: 'User not found' }, 404);

  // Your own profile has no "shared with you" — every project you can reach would
  // qualify, which turns a section about overlap into a second project list.
  if (other.id === caller.id) return c.json([]);

  // Intersect what each side can reach, rather than hand-rolling owner-union-member.
  // The old join predated organizations and would have silently omitted every
  // project shared through one — and duplicating the seam's logic is exactly how
  // it drifts. Computing the other person's set is safe because the result is
  // intersected with the caller's, so nothing surfaces that they couldn't see.
  const [mine, theirs] = await Promise.all([
    accessibleProjectIds(caller.id, 'read'),
    accessibleProjectIds(other.id, 'read'),
  ]);
  const theirSet = new Set(theirs);
  const sharedIds = mine.filter((id) => theirSet.has(id));
  if (sharedIds.length === 0) return c.json([]);

  const rows = await db
    .select()
    .from(projects)
    .where(and(eq(projects.isArchived, false), inArray(projects.id, sharedIds)))
    .orderBy(projects.name);

  const levels = await resolveProjectAccessLevels(caller.id, rows);

  const shared: SharedProject[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    color: r.color,
    access: (levels.get(r.id) ?? 'view') as ProjectAccess,
  }));

  return c.json(shared);
});

// PATCH /api/users/me { name?, bio? }
// Your own display name and bio. Handle is NOT here — it has its own endpoint because
// it needs uniqueness and reserved-word handling that a generic profile patch would
// have to duplicate.
router.patch('/me', async (c) => {
  const user = await getCurrentUser(c);

  const body = await c.req.json().catch(() => null);
  const parsed = UpdateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  // An empty patch is a no-op, not an error — but it must not write `updatedAt` and
  // must not build a `set({})`, which Drizzle rejects at runtime.
  const { name, bio } = parsed.data;
  if (name === undefined && bio === undefined) return c.json(user);

  const [updated] = await db
    .update(users)
    .set({
      ...(name !== undefined ? { name } : {}),
      // `bio` may legitimately be null here — that's the clear, not an omission.
      ...(bio !== undefined ? { bio } : {}),
      updatedAt: new Date(),
    })
    .where(eq(users.id, user.id))
    .returning();

  if (!updated) return c.json({ error: 'User not found' }, 404);
  return c.json(updated);
});

// PATCH /api/users/me/handle { handle }
// Claim or rename. Renaming is allowed — a handle is an address, not an identity, and
// people mistype them during onboarding. The old handle is released immediately and
// becomes claimable by anyone, which is worth knowing: a handle saved in someone
// else's link can later point at a different person.
router.patch('/me/handle', async (c) => {
  const user = await getCurrentUser(c);

  const body = await c.req.json().catch(() => null);
  const parsed = ClaimHandleSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.flatten() }, 400);
  }

  const handle = parsed.data.handle;
  if (user.handle === handle) return c.json(user);

  // One namespace with organizations — lucidity.my/<handle> has to resolve to
  // exactly one thing. The unique index only covers this table, so the org half
  // is checked here (and the mirror lives in routes/organizations.ts).
  if (await handleTaken(handle)) {
    return c.json({ error: 'That handle is taken' }, 409);
  }

  try {
    const [updated] = await db
      .update(users)
      .set({ handle, updatedAt: new Date() })
      .where(eq(users.id, user.id))
      .returning();

    if (!updated) return c.json({ error: 'User not found' }, 404);
    return c.json(updated);
  } catch (e) {
    if (isUniqueViolation(e)) {
      return c.json({ error: 'That handle is taken' }, 409);
    }
    throw e;
  }
});

export default router;
