import { uuidv7 } from 'uuidv7';
import { comments, commentMentions, messages, messageReceipts, notifications, reminderDevices, reminderDeliveries, projects, users, tasks, and, eq, inArray, sql } from '@lucidity/db';
import { commentMentionTokens, taskIdentifier } from '@lucidity/shared';
import type { CommentMentionCandidate } from '@lucidity/shared';
import { db, afterDatabaseCommit, withDatabaseTransaction } from './db.js';
import { assertAssignable, assertTaskAccess } from './authz.js';
import { assertSocialContact, messagingState, socialMutation } from './messagingSafety.js';
import { findOrCreateDirectConversation } from './directMessages.js';
import { getCurrentUser } from './auth.js';
import { notifyUser } from '../room/index.js';
import type { MiddlewareHandler } from 'hono';

export const commentMutation: MiddlewareHandler = async (c, next) => {
  await getCurrentUser(c);
  await withDatabaseTransaction(async () => {
    // Same order as task writes. Access and mentions are checked inside this commit.
    await db.execute(sql`SELECT pg_advisory_xact_lock_shared(721439811123)`);
    await socialMutation(c, next);
  });
};

type Task = typeof tasks.$inferSelect;
type Actor = Awaited<ReturnType<typeof getCurrentUser>>;

export async function mentionCandidates(task: Task, actorId: string, query: string, handles?: string[]): Promise<CommentMentionCandidate[]> {
  const candidates = await db.select({ userId: users.id, handle: users.handle, name: users.name, avatarUrl: users.avatarUrl })
    .from(users).where(and(
      sql`${users.handle} IS NOT NULL`,
      handles ? inArray(users.handle, handles) : sql`(strpos(lower(${users.name}), ${query.toLowerCase()}) > 0 OR strpos(${users.handle}, ${query.toLowerCase()}) > 0)`,
      // Public visibility must not make strangers discoverable or mentionable.
      sql`(${users.id} = ${task.userId}::uuid OR EXISTS (
        SELECT 1 FROM projects p WHERE p.id = ${task.projectId}::uuid AND (
          p.user_id = ${users.id} OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ${users.id})
          OR EXISTS (SELECT 1 FROM organization_members om WHERE om.organization_id = p.organization_id AND om.user_id = ${users.id} AND om.suspended_at IS NULL AND om.role <> 'guest')
        )
      ))`,
    )).orderBy(users.handle).limit(handles ? 20 : 50);
  const allowed: CommentMentionCandidate[] = [];
  for (const person of candidates) {
    try {
      await assertAssignable(person.userId, task.projectId, task.userId);
      await assertTaskAccess(person.userId, task, 'read');
      if (actorId !== person.userId) await assertSocialContact(actorId, person.userId);
      allowed.push({ ...person, handle: person.handle! });
    } catch (error) {
      if (![403, 404].includes((error as { statusCode?: number }).statusCode ?? 0)) throw error;
    }
  }
  return allowed.slice(0, 20);
}

export async function withCommentMentions<T extends { id: string }>(rows: T[]) {
  if (!rows.length) return [];
  const mentions = await db.select().from(commentMentions).where(and(
    inArray(commentMentions.commentId, rows.map((row) => row.id)), eq(commentMentions.active, true),
  ));
  return rows.map((row) => ({ ...row, mentions: mentions.filter((mention) => mention.commentId === row.id)
    .map(({ userId, handle }) => ({ userId, handle })) }));
}

/** Saves current resolved identities and emits only the first mention of each recipient. */
export async function notifyCommentMentions(task: Task, comment: typeof comments.$inferSelect, actor: Actor) {
  const handles = [...new Set(commentMentionTokens(comment.content).map((token) => token.handle))].slice(0, 20);
  const recipients = handles.length ? await mentionCandidates(task, actor.id, '', handles) : [];
  await db.update(commentMentions).set({ active: false }).where(eq(commentMentions.commentId, comment.id));
  const [project] = task.projectId ? await db.select({ key: projects.key }).from(projects).where(eq(projects.id, task.projectId)) : [];
  const label = taskIdentifier(project?.key, task.taskNumber) ?? task.title;
  for (const person of recipients) {
    const inserted = await db.insert(commentMentions).values({ id: uuidv7(), commentId: comment.id, userId: person.userId, handle: person.handle })
      .onConflictDoNothing().returning();
    await db.update(commentMentions).set({ active: true, handle: person.handle })
      .where(and(eq(commentMentions.commentId, comment.id), eq(commentMentions.userId, person.userId)));
    if (!inserted.length || person.userId === actor.id) continue;
    const summary = `${actor.name} mentioned you in ${label}: ${comment.content.slice(0, 160)}`;
    // A newly added mention replaces an earlier ordinary comment notification.
    await db.delete(notifications).where(and(eq(notifications.userId, person.userId), eq(notifications.commentId, comment.id), eq(notifications.kind, 'commented')));
    const notificationId = uuidv7();
    await db.insert(notifications).values({ id: notificationId, userId: person.userId, actorId: actor.id,
      kind: 'mentioned', summary, targetType: 'task', targetId: task.id, commentId: comment.id });
    const devices = await db.select({ id: reminderDevices.id }).from(reminderDevices)
      .where(and(eq(reminderDevices.userId, person.userId), eq(reminderDevices.disabled, false)));
    if (devices.length) await db.insert(reminderDeliveries).values(devices.map((device) => ({
      deviceId: device.id, taskId: task.id, notificationId,
      deliveryKey: `mention:${comment.id}`, scheduledAt: new Date(),
    }))).onConflictDoNothing();
    if (!(await messagingState(actor.id, person.userId)).canMessage) continue;
    const { id: conversationId } = await findOrCreateDirectConversation(actor.id, person.userId);
    const [message] = await db.insert(messages).values({ id: uuidv7(), conversationId, senderUserId: actor.id,
      senderKind: comment.authorKind === 'agent' ? 'agent' : 'human',
      content: `${actor.name} mentioned @${person.handle} in ${label}\n${comment.content.slice(0, 240)}`,
      taskId: task.id, commentId: comment.id }).returning();
    await db.insert(messageReceipts).values({ id: uuidv7(), messageId: message!.id, userId: person.userId });
    const event = { type: 'message', conversationId, message: { ...message, authorHandle: actor.handle, authorName: actor.name, authorAvatarUrl: actor.avatarUrl } };
    afterDatabaseCommit(() => { notifyUser(person.userId, event); notifyUser(actor.id, event); });
  }
  return recipients.map(({ userId, handle }) => ({ userId, handle }));
}
