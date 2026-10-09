import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import {
  connections,
  users,
  eq,
  and,
  or,
  sql,
  desc,
  inArray,
} from '@lucidity/db';
import { CreateConnectionSchema } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';

import { socialMutation, assertSocialContact } from '../lib/messagingSafety.js';

const router = new Hono();
router.use('*', socialMutation);

/**
 * Connection requests.
 *
 * The table is directional (requester → addressee) but an accepted connection is
 * symmetric, so every read here has to consider both columns. A query that only
 * checks `requesterId = me` returns half a user's connections and looks correct
 * right up until someone else initiates.
 */

/** The other party, whichever column the caller isn't in. */
const otherUserId = (
  row: { requesterId: string; addresseeId: string },
  me: string,
) => (row.requesterId === me ? row.addresseeId : row.requesterId);

/** Either direction of a pair, in one predicate. */
const betweenUsers = (a: string, b: string) =>
  or(
    and(eq(connections.requesterId, a), eq(connections.addresseeId, b)),
    and(eq(connections.requesterId, b), eq(connections.addresseeId, a)),
  );

/** Rows where the caller is on either end. */
const involvingUser = (me: string) =>
  or(eq(connections.requesterId, me), eq(connections.addresseeId, me));

// POST /api/connections { handle } — send a request.
router.post('/', async (c) => {
  const user = await getCurrentUser(c);

  const body = await c.req.json().catch(() => null);
  const parsed = CreateConnectionSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [target] = await db
    .select({
      id: users.id,
      handle: users.handle,
      name: users.name,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(sql`lower(${users.handle}) = ${parsed.data.handle}`);

  // Same 404 shape as the by-handle lookup, for the same reason: don't let this
  // become a way to enumerate who exists.
  if (!target) return c.json({ error: 'User not found' }, 404);
  if (target.id === user.id) {
    return c.json({ error: 'You cannot connect to yourself' }, 400);
  }

  await assertSocialContact(user.id, target.id);

  // The reverse-duplicate check the unique constraint cannot express. Without it,
  // two people who request each other end up with two rows for one relationship and
  // accepting one leaves the other as a permanent phantom request.
  const [existing] = await db
    .select()
    .from(connections)
    .where(betweenUsers(user.id, target.id));

  if (existing) {
    if (existing.status === 'accepted') {
      return c.json({ error: 'Already connected' }, 409);
    }
    // They already asked you — treat a request back as the accept it obviously is,
    // rather than erroring on a duplicate the user can't see or resolve.
    if (existing.addresseeId === user.id) {
      const [accepted] = await db
        .update(connections)
        .set({ status: 'accepted' })
        .where(eq(connections.id, existing.id))
        .returning();
      return c.json(
        {
          id: accepted!.id,
          status: accepted!.status,
          direction: 'incoming' as const,
          createdAt: accepted!.createdAt,
          user: target,
        },
        200,
      );
    }
    return c.json({ error: 'Request already pending' }, 409);
  }

  const [created] = await db
    .insert(connections)
    .values({
      id: uuidv7(),
      requesterId: user.id,
      addresseeId: target.id,
      status: 'pending',
    })
    .returning();

  return c.json(
    {
      id: created!.id,
      status: created!.status,
      direction: 'outgoing' as const,
      createdAt: created!.createdAt,
      user: target,
    },
    201,
  );
});

// GET /api/connections — accepted connections only, newest first.
router.get('/', async (c) => {
  const user = await getCurrentUser(c);

  const rows = await db
    .select({
      id: connections.id,
      requesterId: connections.requesterId,
      addresseeId: connections.addresseeId,
      status: connections.status,
      createdAt: connections.createdAt,
    })
    .from(connections)
    .where(and(involvingUser(user.id), eq(connections.status, 'accepted')))
    .orderBy(desc(connections.id));

  return c.json(await withOtherUser(rows, user.id));
});

// GET /api/connections/pending — requests waiting on YOU to answer.
// Deliberately not the same list as your own outgoing requests: this one is
// actionable and drives a badge, the other is just status.
router.get('/pending', async (c) => {
  const user = await getCurrentUser(c);

  const rows = await db
    .select({
      id: connections.id,
      requesterId: connections.requesterId,
      addresseeId: connections.addresseeId,
      status: connections.status,
      createdAt: connections.createdAt,
    })
    .from(connections)
    .where(
      and(
        eq(connections.addresseeId, user.id),
        eq(connections.status, 'pending'),
      ),
    )
    .orderBy(desc(connections.id));

  return c.json(await withOtherUser(rows, user.id));
});

// GET /api/connections/outgoing — requests you sent that haven't been answered.
router.get('/outgoing', async (c) => {
  const user = await getCurrentUser(c);

  const rows = await db
    .select({
      id: connections.id,
      requesterId: connections.requesterId,
      addresseeId: connections.addresseeId,
      status: connections.status,
      createdAt: connections.createdAt,
    })
    .from(connections)
    .where(
      and(
        eq(connections.requesterId, user.id),
        eq(connections.status, 'pending'),
      ),
    )
    .orderBy(desc(connections.id));

  return c.json(await withOtherUser(rows, user.id));
});

// POST /api/connections/:id/accept — addressee only.
router.post('/:id/accept', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  // Only the addressee may accept, and only while pending. Scoping the UPDATE itself
  // rather than checking first means there's no window between the check and the
  // write — and a requester trying to accept their own request just finds no row.
  const [request] = await db.select().from(connections).where(and(
    eq(connections.id, id), eq(connections.addresseeId, user.id), eq(connections.status, 'pending'),
  ));
  if (!request) return c.json({ error: 'No pending request to accept' }, 404);
  await assertSocialContact(user.id, request.requesterId);

  const [updated] = await db
    .update(connections)
    .set({ status: 'accepted' })
    .where(
      and(
        eq(connections.id, id),
        eq(connections.addresseeId, user.id),
        eq(connections.status, 'pending'),
      ),
    )
    .returning();

  if (!updated) return c.json({ error: 'No pending request to accept' }, 404);

  const [other] = await db
    .select({
      id: users.id,
      handle: users.handle,
      name: users.name,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(eq(users.id, updated.requesterId));

  return c.json({
    id: updated.id,
    status: updated.status,
    direction: 'incoming' as const,
    createdAt: updated.createdAt,
    user: other,
  });
});

// POST /api/connections/:id/decline — addressee only. Deletes rather than marking a
// status: a refusal shouldn't be a record either side can read, and deleting lets the
// requester ask again later instead of being stuck in a terminal state.
router.post('/:id/decline', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  const [deleted] = await db
    .delete(connections)
    .where(
      and(
        eq(connections.id, id),
        eq(connections.addresseeId, user.id),
        eq(connections.status, 'pending'),
      ),
    )
    .returning();

  if (!deleted) return c.json({ error: 'No pending request to decline' }, 404);
  return c.body(null, 204);
});

// DELETE /api/connections/:id — either party may remove, at any status. Doubles as
// "cancel my outgoing request", which is why it isn't restricted to accepted rows.
router.delete('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  const [deleted] = await db
    .delete(connections)
    .where(and(eq(connections.id, id), involvingUser(user.id)))
    .returning();

  if (!deleted) return c.json({ error: 'Connection not found' }, 404);
  return c.body(null, 204);
});

/**
 * Join the counterpart user onto each row and resolve `direction` relative to the
 * caller. Done server-side so no client has to compare ids to decide whether to
 * render "Accept" or "Pending" — two clients would get that subtly different.
 */
async function withOtherUser(
  rows: Array<{
    id: string;
    requesterId: string;
    addresseeId: string;
    status: 'pending' | 'accepted';
    createdAt: Date | null;
  }>,
  me: string,
) {
  if (rows.length === 0) return [];

  const otherIds = [...new Set(rows.map((r) => otherUserId(r, me)))];
  const people = await db
    .select({
      id: users.id,
      handle: users.handle,
      name: users.name,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(inArray(users.id, otherIds));
  const byId = new Map(people.map((p) => [p.id, p]));

  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    direction:
      r.requesterId === me ? ('outgoing' as const) : ('incoming' as const),
    createdAt: r.createdAt,
    user: byId.get(otherUserId(r, me)) ?? null,
  }));
}

export default router;
