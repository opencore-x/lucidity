import { Hono } from 'hono';
import { CommandEventSchema, UpdateCommandEventSchema } from '@lucidity/shared';
import { commandEvents, and, asc, eq, gte, lt, sql } from '@lucidity/db';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';

/** How long instructions are kept for the Fast mode review. */
const KEEP_DAYS = 14;

/**
 * The record of what was said to Fast mode and Chat, for the review automation that looks for
 * what to improve. Only for accounts with the smart-capture grant, the same gate as Fast mode's
 * interpreter, and only ever the caller's own instructions.
 */
export function createCommandEventRouter() {
  const router = new Hono();
  const granted = async (userId: string) => {
    const grant = await db.execute(sql`SELECT 1 FROM feature_grants g WHERE capture_grant_matches(g.id, ${userId}::uuid, NULL) LIMIT 1`);
    return (grant as unknown as { rows: unknown[] }).rows.length > 0;
  };

  router.post('/', async (c) => {
    const user = await getCurrentUser(c);
    const parsed = CommandEventSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
    if (!(await granted(user.id))) return c.json({ recorded: false }, 202);
    await db.insert(commandEvents).values({ ...parsed.data, userId: user.id }).onConflictDoNothing();
    // Keep only the last two weeks; cheap enough to do on every write.
    await db.delete(commandEvents).where(and(
      eq(commandEvents.userId, user.id),
      lt(commandEvents.createdAt, sql`now() - make_interval(days => ${KEEP_DAYS})`),
    ));
    return c.json({ recorded: true }, 201);
  });

  router.patch('/:id', async (c) => {
    const user = await getCurrentUser(c);
    const parsed = UpdateCommandEventSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
    const updated = await db.update(commandEvents)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(commandEvents.id, c.req.param('id')), eq(commandEvents.userId, user.id)))
      .returning({ id: commandEvents.id });
    return updated.length ? c.json({ updated: true }) : c.json({ error: 'Not found' }, 404);
  });

  router.get('/', async (c) => {
    const user = await getCurrentUser(c);
    const since = c.req.query('since');
    const updatedSince = c.req.query('updated_since');
    const limit = Math.min(Math.max(parseInt(c.req.query('limit') || '200', 10) || 200, 1), 500);
    const sinceDate = since ? new Date(since) : undefined;
    const updatedDate = updatedSince ? new Date(updatedSince) : undefined;
    const events = await db.select().from(commandEvents)
      .where(and(
        eq(commandEvents.userId, user.id),
        ...(sinceDate && !Number.isNaN(sinceDate.getTime()) ? [gte(commandEvents.createdAt, sinceDate)] : []),
        ...(updatedDate && !Number.isNaN(updatedDate.getTime()) ? [gte(commandEvents.updatedAt, updatedDate)] : []),
      ))
      .orderBy(asc(updatedSince ? commandEvents.updatedAt : commandEvents.createdAt), asc(commandEvents.id))
      .limit(limit);
    return c.json({ events });
  });

  return router;
}
