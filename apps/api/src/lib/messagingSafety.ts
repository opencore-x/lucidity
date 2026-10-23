import { AsyncLocalStorage } from 'node:async_hooks';
import type { MiddlewareHandler } from 'hono';
import { userBlocks, messagingRestrictions, connections, eq, and, or, sql, inArray } from '@lucidity/db';
import { db, withDatabaseTransaction, afterDatabaseCommit } from './db.js';
import { createError } from './errors.js';
import { getCurrentUser } from './auth.js';
import { notifyUser } from '../room/index.js';

const deliveries = new AsyncLocalStorage<Array<() => void>>();

// Serialize the small social-write surface, including block/send and moderator
// actions. Unlike a process mutex this also protects across API restarts/replicas.
export const socialMutation: MiddlewareHandler = async (c, next) => {
  if (c.req.method === 'GET') return next();
  // Authenticate before taking the shared lock; Clerk/network failures must not
  // stall every social write behind an unauthenticated request.
  await getCurrentUser(c);
  const pending: Array<() => void> = [];
  await withDatabaseTransaction(async () => {
    await db.execute(sql`select pg_advisory_xact_lock(746382019)`);
    await deliveries.run(pending, next);
    if (c.error) throw c.error;
    if (c.res.status < 400) for (const publish of pending) afterDatabaseCommit(publish);
  });
};

export function afterSocialCommit(action: () => void): void {
  const pending = deliveries.getStore();
  if (!pending) throw new Error('Social delivery must follow a transaction');
  pending.push(action);
}

export function notifySocialUser(...args: Parameters<typeof notifyUser>): void {
  afterSocialCommit(() => { notifyUser(...args); });
}

export async function messagingState(me: string, other: string) {
  const blocks = await db.select().from(userBlocks).where(or(
    and(eq(userBlocks.userId, me), eq(userBlocks.blockedUserId, other)),
    and(eq(userBlocks.userId, other), eq(userBlocks.blockedUserId, me)),
  ));
  const restricted = await db.select({ id: messagingRestrictions.userId }).from(messagingRestrictions)
    .where(inArray(messagingRestrictions.userId, [me, other]));
  const [connection] = await db.select({ id: connections.id }).from(connections).where(and(
    eq(connections.status, 'accepted'), or(
      and(eq(connections.requesterId, me), eq(connections.addresseeId, other)),
      and(eq(connections.requesterId, other), eq(connections.addresseeId, me)),
    ),
  ));
  return { blockedByMe: blocks.some(b => b.userId === me),
    canMessage: Boolean(connection) && blocks.length === 0 && restricted.length === 0 };
}

export async function assertSocialContact(me: string, other: string, requireConnection = false) {
  if (requireConnection) {
    if (!(await messagingState(me, other)).canMessage)
      throw createError('MESSAGING_UNAVAILABLE', 'Messaging is unavailable for this conversation.', 403);
    return;
  }
  const [row] = await db.execute(sql`SELECT 1 WHERE
    EXISTS (SELECT 1 FROM user_blocks WHERE (user_id = ${me}::uuid AND blocked_user_id = ${other}::uuid)
      OR (user_id = ${other}::uuid AND blocked_user_id = ${me}::uuid))
    OR EXISTS (SELECT 1 FROM messaging_restrictions WHERE user_id IN (${me}::uuid, ${other}::uuid))
  `).then(result => (result as { rows: unknown[] }).rows);
  if (row) throw createError('MESSAGING_UNAVAILABLE', 'This connection is unavailable.', 403);
}

export async function requireModerator(c: Parameters<typeof getCurrentUser>[0]) {
  const user = await getCurrentUser(c);
  const ids = (process.env.LUCIDITY_MODERATOR_USER_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean);
  if (!ids.includes(user.id)) throw createError('FORBIDDEN', 'Moderator access required.', 403);
  return user;
}
