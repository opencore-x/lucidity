import { Hono } from 'hono';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { userBlocks, messageReports, messagingRestrictions, messages, conversations, conversationParticipants,
  connections, users, eq, and, or, desc, sql } from '@lucidity/db';
import { MessageReportSchema } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { createError } from '../lib/errors.js';
import { socialMutation, messagingState, requireModerator } from '../lib/messagingSafety.js';
import { consumeRateLimit } from '../lib/rateLimit.js';

const router = new Hono();
router.use('*', async (c, next) => { c.header('Cache-Control', 'no-store'); await next(); });
router.use('*', socialMutation);
const uuid = (value: string) => {
  if (!z.uuid().safeParse(value).success) throw createError('BAD_REQUEST', 'Invalid identifier.', 400);
  return value;
};

router.get('/blocks', async c => {
  const user = await getCurrentUser(c);
  return c.json(await db.select({ userId: users.id, handle: users.handle, name: users.name })
    .from(userBlocks).innerJoin(users, eq(users.id, userBlocks.blockedUserId))
    .where(eq(userBlocks.userId, user.id)).orderBy(desc(userBlocks.createdAt)));
});

router.get('/users/:id', async c => {
  const user = await getCurrentUser(c);
  return c.json(await messagingState(user.id, uuid(c.req.param('id'))));
});

router.put('/blocks/:id', async c => {
  const user = await getCurrentUser(c);
  const targetId = uuid(c.req.param('id'));
  if (targetId === user.id) return c.json({ error: 'You cannot block yourself.' }, 400);
  const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, targetId));
  if (!target) return c.json({ error: 'Person not found.' }, 404);
  await db.insert(userBlocks).values({ id: uuidv7(), userId: user.id, blockedUserId: targetId }).onConflictDoNothing();
  await db.delete(connections).where(or(
    and(eq(connections.requesterId, user.id), eq(connections.addresseeId, targetId)),
    and(eq(connections.requesterId, targetId), eq(connections.addresseeId, user.id)),
  ));
  return c.json({ blockedByMe: true, canMessage: false });
});

router.delete('/blocks/:id', async c => {
  const user = await getCurrentUser(c);
  await db.delete(userBlocks).where(and(eq(userBlocks.userId, user.id), eq(userBlocks.blockedUserId, uuid(c.req.param('id')))));
  return c.body(null, 204);
});

router.post('/reports', async c => {
  const user = await getCurrentUser(c);
  const parsed = MessageReportSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Choose a reason and keep details under 2,000 characters.' }, 400);
  const input = parsed.data;
  const [message] = await db.select({ id: messages.id, sender: messages.senderUserId, content: messages.content })
    .from(messages).innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(conversationParticipants, and(eq(conversationParticipants.conversationId, messages.conversationId), eq(conversationParticipants.userId, user.id)))
    .where(and(eq(messages.id, input.messageId), eq(conversations.kind, 'dm')));
  if (!message || message.sender === user.id) return c.json({ error: 'Message not found.' }, 404);
  const [existing] = await db.select().from(messageReports).where(or(eq(messageReports.id, input.id),
    and(eq(messageReports.reporterId, user.id), eq(messageReports.messageId, input.messageId))));
  if (existing) {
    if (existing.reporterId !== user.id || existing.messageId !== input.messageId) return c.json({ error: 'Report ID is already in use.' }, 409);
    return c.json({ id: existing.id, status: existing.status }, 200);
  }
  // Durable limit survives process restarts and applies before retaining evidence.
  const recent = await db.select({ count: sql<number>`count(*)::int` }).from(messageReports).where(and(
    eq(messageReports.reporterId, user.id), sql`${messageReports.createdAt} > now() - interval '1 day'`,
  ));
  if (recent[0]!.count >= 20) return c.json({ error: 'Report limit reached. Contact dev@opencore.in for help.' }, 429);
  await db.insert(messageReports).values({ id: input.id, reporterId: user.id, reportedUserId: message.sender,
    messageId: message.id, reason: input.reason, details: input.details, evidence: message.content });
  return c.json({ id: input.id, status: 'open' }, 201);
});

// No organization role grants access to private message reports. Operators must
// be explicitly allowlisted in server configuration, empty by default.
router.get('/moderation/reports', async c => {
  await requireModerator(c);
  const status = c.req.query('status') ?? 'open';
  if (!['open', 'dismissed', 'removed', 'restricted'].includes(status)) return c.json({ error: 'Invalid status.' }, 400);
  const before = c.req.query('before');
  if (before) uuid(before);
  return c.json(await db.select().from(messageReports).where(and(eq(messageReports.status, status),
    before ? sql`${messageReports.id} < ${before}::uuid` : undefined)).orderBy(desc(messageReports.id)).limit(50));
});

router.post('/moderation/reports/:id', async c => {
  const moderator = await requireModerator(c);
  const input = z.object({ action: z.enum(['dismiss', 'remove', 'restrict']), note: z.string().trim().min(1).max(2000) })
    .safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: 'Choose an action and provide a review note.' }, 400);
  const [report] = await db.select().from(messageReports).where(eq(messageReports.id, uuid(c.req.param('id'))));
  if (!report) return c.json({ error: 'Report not found.' }, 404);
  if (report.status !== 'open') return c.json({ error: 'This report has already been reviewed.' }, 409);
  const { action, note } = input.data;
  if (action === 'restrict' && !report.reportedUserId)
    return c.json({ error: 'This account was deleted. Remove the content or dismiss the report.' }, 409);
  if (action !== 'dismiss' && report.messageId) {
    await db.update(messages).set({ content: 'Message removed after review.', taskId: null, commentId: null }).where(eq(messages.id, report.messageId));
  }
  if (action === 'restrict' && report.reportedUserId) {
    await db.insert(messagingRestrictions).values({ userId: report.reportedUserId, reviewerId: moderator.id, reason: note })
      .onConflictDoUpdate({ target: messagingRestrictions.userId, set: { reviewerId: moderator.id, reason: note } });
  }
  const status = { dismiss: 'dismissed', remove: 'removed', restrict: 'restricted' }[action];
  await db.update(messageReports).set({ status, reviewerId: moderator.id, resolution: note, resolvedAt: new Date() })
    .where(eq(messageReports.id, report.id));
  return c.json({ id: report.id, status });
});

router.delete('/moderation/restrictions/:id', async c => {
  await requireModerator(c);
  if (!consumeRateLimit('moderation-restore', 30, 60_000)) return c.json({ error: 'Try again later.' }, 429);
  await db.delete(messagingRestrictions).where(eq(messagingRestrictions.userId, uuid(c.req.param('id'))));
  return c.body(null, 204);
});

export default router;
