import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { lucidInvocations, comments, tasks, users, conversations, conversationParticipants,
  messages, messageReceipts, eq, and, or, inArray, desc, sql } from '@lucidity/db';
import { hasLucidMention, InvocationRoutingSchema, type LucidInvocation, type LucidInvocationContext, type LucidSource } from '@lucidity/shared';
import { db, afterDatabaseCommit } from './db.js';
import { assertTaskAccess } from './authz.js';
import { assertSocialContact } from './messagingSafety.js';
import { createError } from './errors.js';
import { isObjectionableMessage } from './messageFilter.js';
import { notifyUser } from '../room/index.js';

export type InvocationRow = typeof lucidInvocations.$inferSelect;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unavailable = () => createError('INVOCATION_UNAVAILABLE', 'The source or permission changed. Send a new request if you still need help.', 409);
export const waitingDetail = 'Waiting for your computer. Lucid will start when it connects.';

export async function lucidIdentityAvailable(): Promise<boolean> {
  // Reserved for new accounts already. A legacy person's identity takes precedence.
  const [collision] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.handle}) = 'lucid'`).limit(1);
  return !collision;
}

export function invocationSource(row: InvocationRow): LucidSource {
  return row.commentId
    ? { kind: 'comment', taskId: row.taskId!, commentId: row.commentId }
    : { kind: 'message', conversationId: row.conversationId!, messageId: row.messageId! };
}

export function privateInvocation(row: InvocationRow): LucidInvocation {
  const stale = row.status === 'running' && Date.now() - (row.heartbeatAt?.getTime() ?? 0) > 45_000;
  const routing = row.routing ? InvocationRoutingSchema.parse(row.routing) : undefined;
  return { id: row.id, source: invocationSource(row), invokerId: row.userId, status: row.status,
    ...(routing ? { routingState: routing.state } : {}),
    ...(row.hasFollowup ? { hasFollowup: true } : {}),
    replyId: row.replyId, hasPrivateReply: row.response !== null, sharedReplyId: row.sharedReplyId, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    detail: stale ? 'Connection lost. Reconnect your computer to recover this run; it will not be started again.' : row.detail };
}

export async function assertInvocationAccess(row: InvocationRow, userId: string, write = false) {
  if (row.userId !== userId) throw createError('INVOCATION_NOT_FOUND', 'Invocation not found', 404);
  if (row.taskId) {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, row.taskId));
    if (!task || task.deletedAt) throw unavailable();
    await assertTaskAccess(userId, task, write ? 'write' : 'read');
    if (userId !== task.userId) await assertSocialContact(userId, task.userId);
    return;
  }
  const [conversation] = await db.select().from(conversations).where(eq(conversations.id, row.conversationId!));
  const participants = await db.select({ id: conversationParticipants.userId }).from(conversationParticipants)
    .where(eq(conversationParticipants.conversationId, row.conversationId!));
  if (conversation?.kind !== 'dm' || participants.length !== 2 || !participants.some((p) => p.id === userId)) throw unavailable();
  await assertSocialContact(userId, participants.find((p) => p.id !== userId)!.id, true);
}

/** Reload source context and access at claim, heartbeat and publication. */
export async function invocationContext(row: InvocationRow): Promise<LucidInvocationContext> {
  await assertInvocationAccess(row, row.userId, true);
  if (!(await lucidIdentityAvailable())) throw unavailable();
  const [invoker] = await db.select({ id: users.id, name: users.name, handle: users.handle }).from(users).where(eq(users.id, row.userId));
  if (!invoker) throw unavailable();
  const common = { invocationId: row.id, invoker, requestedAt: row.createdAt.toISOString(), source: invocationSource(row) };
  if (row.commentId) {
    const [source] = await db.select().from(comments).where(and(eq(comments.id, row.commentId), eq(comments.taskId, row.taskId!)));
    if (!source || source.userId !== row.userId || source.authorKind !== 'human' || isObjectionableMessage(source.content) ||
      hash([source.content, source.updatedAt]) !== row.sourceRevision) throw unavailable();
    const [task] = await db.select().from(tasks).where(eq(tasks.id, row.taskId!));
    const history = await db.select({ id: comments.id, author: users.name, kind: comments.authorKind, content: comments.content, authorId: comments.userId, authorHandle: users.handle, createdAt: comments.createdAt, replyToId: comments.replyToId })
      .from(comments).innerJoin(users, eq(users.id, comments.userId))
      .where(and(eq(comments.taskId, row.taskId!), sql`${comments.id} < ${source.id}::uuid`)).orderBy(desc(comments.id)).limit(31);
    return { ...common, instruction: source.content.slice(0, 16_000),
      task: { ...task!, description: task!.description?.slice(0, 16_000) ?? null },
      discussionHasMore: history.length > 30,
      discussion: history.slice(0, 30).reverse().map((item) => ({ ...item, createdAt: item.createdAt?.toISOString(), content: item.content.slice(0, 4000) })) };
  }
  const [source] = await db.select().from(messages).where(and(eq(messages.id, row.messageId!), eq(messages.conversationId, row.conversationId!)));
  if (!source || source.senderUserId !== row.userId || source.senderKind !== 'human' || source.taskId || source.commentId || isObjectionableMessage(source.content) ||
    hash([source.content, source.createdAt]) !== row.sourceRevision) throw unavailable();
  const history = await db.select({ id: messages.id, author: users.name, kind: messages.senderKind, content: messages.content, authorId: messages.senderUserId, authorHandle: users.handle, createdAt: messages.createdAt, replyToId: messages.replyToId })
    .from(messages).innerJoin(users, eq(users.id, messages.senderUserId))
    .where(and(eq(messages.conversationId, row.conversationId!), sql`${messages.id} < ${source.id}::uuid`)).orderBy(desc(messages.id)).limit(31);
  const participants = await db.select({ id: users.id, name: users.name, handle: users.handle })
    .from(conversationParticipants).innerJoin(users, eq(users.id, conversationParticipants.userId))
    .where(eq(conversationParticipants.conversationId, row.conversationId!)).orderBy(users.id);
  return { ...common, participants, instruction: source.content, discussionHasMore: history.length > 30,
      discussion: history.slice(0, 30).reverse().map((item) => ({ ...item, createdAt: item.createdAt?.toISOString(), content: item.content.slice(0, 4000) })) };
}

export async function enqueueLucid(source: typeof comments.$inferSelect | typeof messages.$inferSelect, requested: boolean, timeZone?: string) {
  const comment = 'authorKind' in source;
  const human = comment ? source.authorKind === 'human' : source.senderKind === 'human';
  if (!requested || !human || !hasLucidMention(source.content)) return;
  // A legacy person's @lucid mention remains an ordinary message, even in new clients.
  if (!(await lucidIdentityAvailable())) return;
  if (isObjectionableMessage(source.content)) throw createError('UNSAFE_INVOCATION', 'Lucid cannot respond to this request. Please revise it before sending.', 400);
  const capturedAt = new Date();
  const [row] = await db.insert(lucidInvocations).values({ id: uuidv7(), replyId: uuidv7(),
    createdAt: capturedAt, updatedAt: capturedAt,
    userId: comment ? source.userId : source.senderUserId,
    taskId: comment ? source.taskId : null, commentId: comment ? source.id : null,
    conversationId: comment ? null : source.conversationId, messageId: comment ? null : source.id,
    sourceRevision: hash([source.content, comment ? source.updatedAt : source.createdAt]), detail: waitingDetail,
  }).onConflictDoNothing().returning();
  if (!row) throw createError('INVOCATION_SOURCE_USED', 'This request was already handled. Send a new message to start another run.', 409);
  await invocationContext(row);
  const { prepareFollowup } = await import('./lucidFollowups.js');
  return privateInvocation(await prepareFollowup(row, timeZone) ?? row);
}

export async function withLucidInvocations<T extends { id: string }>(rows: T[], userId: string) {
  if (!rows.length) return rows.map((row) => ({ ...row, lucidInvocation: undefined as LucidInvocation | undefined }));
  const ids = rows.map((row) => row.id);
  const runs = await db.select().from(lucidInvocations).where(and(eq(lucidInvocations.userId, userId), or(
    inArray(lucidInvocations.commentId, ids), inArray(lucidInvocations.messageId, ids), inArray(lucidInvocations.sharedReplyId, ids),
  )));
  const bySource = new Map(runs.flatMap((run) => [[run.commentId ?? run.messageId!, run], [run.sharedReplyId ?? run.replyId, run]] as const));
  return rows.map((row) => ({ ...row, lucidInvocation: bySource.has(row.id) ? privateInvocation(bySource.get(row.id)!) : undefined }));
}

export async function validInvocation(row: InvocationRow) {
  try {
    const context = await invocationContext(row);
    if (row.contextHash && row.contextHash !== invocationContextHash(context)) throw unavailable();
    return context;
  } catch (error) {
    if (![403, 404, 409].includes((error as { statusCode?: number }).statusCode ?? 0)) throw error;
    await db.update(lucidInvocations).set({ status: 'invalidated', detail: unavailable().message, updatedAt: new Date() })
      .where(eq(lucidInvocations.id, row.id));
    return null;
  }
}

// Task fields may change through this invocation's tools. The request and prior
// discussion must remain unchanged; access is still rechecked above each time.
export const invocationContextHash = ({ task: _task, ...context }: LucidInvocationContext) => hash(context);
export const contextHash = hash;

/** Save privately under the same locks as source and access changes. */
export async function completeInvocation(row: InvocationRow, content: string) {
  if (isObjectionableMessage(content)) {
    await db.update(lucidInvocations).set({ status: 'failed', detail: 'Lucid could not return a safe response. Send a new request to try again.', updatedAt: new Date() })
      .where(eq(lucidInvocations.id, row.id));
    return;
  }
  await db.update(lucidInvocations).set({ response: content, status: 'completed',
    detail: 'Your private reply is ready.', updatedAt: new Date() }).where(eq(lucidInvocations.id, row.id));
}

/** Called only by an explicit, owner-authorized share action, under the social locks. */
export async function shareInvocation(row: InvocationRow, content: string) {
  if (isObjectionableMessage(content)) throw createError('UNSAFE_SHARE', 'Edit this text before sharing.', 422);
  const replyId = uuidv7();
  if (row.commentId) {
    await db.insert(comments).values({ id: replyId, taskId: row.taskId!, userId: row.userId,
      content, source: 'claude', authorKind: 'agent', agentClient: 'Lucid', replyToId: row.commentId });
  } else {
    const [message] = await db.insert(messages).values({ id: replyId, conversationId: row.conversationId!,
      senderUserId: row.userId, senderKind: 'agent', content, replyToId: row.messageId }).returning();
    const people = await db.select().from(conversationParticipants).where(eq(conversationParticipants.conversationId, row.conversationId!));
    const recipients = people.filter((p) => p.userId !== row.userId);
    if (recipients.length) await db.insert(messageReceipts).values(recipients.map((person) => ({ id: uuidv7(), messageId: replyId, userId: person.userId })));
    const [author] = await db.select().from(users).where(eq(users.id, row.userId));
    afterDatabaseCommit(() => {
      for (const person of people) notifyUser(person.userId, { type: 'message', conversationId: row.conversationId,
        message: { ...message, authorName: author!.name, authorHandle: author!.handle, authorAvatarUrl: author!.avatarUrl } });
    });
  }
  await db.update(lucidInvocations).set({ sharedReplyId: replyId, updatedAt: new Date() }).where(eq(lucidInvocations.id, row.id));
}
