import { Hono, type Context } from 'hono';
import { db } from '../lib/db.js';
import { notifications, users, eq, and, isNull, desc, sql, inArray, ne } from '@lucidity/db';
import { getCurrentUser } from '../lib/auth.js';
import { z } from 'zod';
import { notFoundError } from '../lib/errors.js';

const router = new Hono();

const PAGE = 50;

// Older Activity clients cannot render an automation target or open it on tap.
function visibleKinds(c: Context) {
  return c.req.query('webhooks') === '1' ? undefined : ne(notifications.kind, 'webhook');
}

/**
 * GET /api/notifications — your feed, newest first.
 *
 * Yours and only yours: there is no path here that takes a user id, and an org
 * admin has no way in. A feed of everything that happened to you is a record of
 * what you work on and who with, and that stays personal.
 */
router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  const before = c.req.query('before');

  const rows = await db
    .select({
      notification: notifications,
      actorName: users.name,
      actorHandle: users.handle,
      actorAvatar: users.avatarUrl,
    })
    .from(notifications)
    .leftJoin(users, eq(users.id, notifications.actorId))
    .where(and(eq(notifications.userId, user.id), visibleKinds(c),
      before ? sql`${notifications.id} < ${before}` : undefined))
    // Ids are uuidv7, so this is newest-first without a second sort column.
    .orderBy(desc(notifications.id))
    .limit(PAGE);

  return c.json(
    rows.map((r) => ({
      ...r.notification,
      actor: r.actorName
        ? {
            id: r.notification.actorId,
            name: r.actorName,
            handle: r.actorHandle,
            avatarUrl: r.actorAvatar,
          }
        : null,
    })),
  );
});

/**
 * GET /api/notifications/unread — just the number.
 *
 * Its own endpoint rather than a count off the list, because this runs on every
 * app foreground and the list does not need to be fetched to draw a badge.
 * Registered before /:id so 'unread' isn't parsed as one.
 */
router.get('/unread', async (c) => {
  const user = await getCurrentUser(c);
  const [row] = await db
    .select({ unread: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, user.id), visibleKinds(c), isNull(notifications.readAt)));
  return c.json({ unread: row?.unread ?? 0 });
});

/** PATCH /api/notifications/read — mark some, or all, as read. */
router.patch('/read', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = z.object({
    ids: z.array(z.uuid()).max(500).optional(),
    commentId: z.uuid().optional(),
    read: z.boolean().default(true),
  }).strict().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Invalid notification selection' }, 400);
  const { ids, commentId, read } = parsed.data;
  const selection = and(eq(notifications.userId, user.id), visibleKinds(c),
    read ? isNull(notifications.readAt) : undefined,
    ids !== undefined ? (ids.length ? inArray(notifications.id, ids) : sql`false`) : undefined,
    commentId ? eq(notifications.commentId, commentId) : undefined);
  await db.update(notifications).set({ readAt: read ? new Date() : null }).where(selection);

  const [row] = await db
    .select({ unread: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, user.id), visibleKinds(c), isNull(notifications.readAt)));
  return c.json({ unread: row?.unread ?? 0 });
});

/** DELETE /api/notifications/:id — clear one row. Yours only. */
router.delete('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  const [existing] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.id, id), eq(notifications.userId, user.id), visibleKinds(c)));
  if (!existing) throw notFoundError('Notification not found');

  await db.delete(notifications).where(eq(notifications.id, id));
  return c.body(null, 204);
});

export default router;
