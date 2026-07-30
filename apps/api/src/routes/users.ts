import { Hono } from 'hono';
import { users, eq, sql } from '@lucidity/db';
import { HandleSchema, ClaimHandleSchema } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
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

  // Your own handle reads as available, so the rename picker doesn't tell you your
  // current handle is taken by you.
  const available = !existing || existing.id === user.id;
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
    })
    .from(users)
    .where(handleMatches(parsed.data));

  if (!found) return c.json({ error: 'User not found' }, 404);
  return c.json(found);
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
