import type { MiddlewareHandler } from 'hono';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import {
  messages,
  messageReceipts,
  projects,
  tasks,
  eq,
  sql,
} from '@lucidity/db';
import { taskIdentifier } from '@lucidity/shared';
import { db, withDatabaseTransaction, afterDatabaseCommit } from './db.js';
import { getCurrentUser } from './auth.js';
import { findOrCreateDirectConversation } from './directMessages.js';
import { messagingState, socialMutation } from './messagingSafety.js';
import { notifyUser } from '../room/index.js';
import { notify } from './notify.js';

/** Keep the assignment, chat message and unread receipt in the same commit. */
export const taskAssignmentMutation: MiddlewareHandler = async (c, next) => {
  const body = await c.req.json().catch(() => null);
  if (!z.uuid().safeParse(body?.assigneeId).success) return next();
  await getCurrentUser(c);
  await withDatabaseTransaction(async () => {
    // Match task-sync's projection -> task-row -> social lock order.
    await db.execute(
      c.req.method === 'PATCH'
        ? sql`SELECT pg_advisory_xact_lock(721439811123)`
        : sql`SELECT pg_advisory_xact_lock_shared(721439811123)`,
    );
    const id = c.req.param('id');
    if (id && z.uuid().safeParse(id).success) {
      await db.execute(
        sql`SELECT id FROM ${tasks} WHERE id = ${id}::uuid FOR UPDATE`,
      );
    }
    await socialMutation(c, next);
  });
};

export async function notifyTaskAssignment(
  task: typeof tasks.$inferSelect,
  actor: Awaited<ReturnType<typeof getCurrentUser>>,
  previousAssigneeId: string | null = null,
): Promise<void> {
  const assigneeId = task.assigneeId;
  if (
    !assigneeId ||
    assigneeId === previousAssigneeId ||
    assigneeId === actor.id
  )
    return;
  const [project] = task.projectId
    ? await db
        .select({ key: projects.key })
        .from(projects)
        .where(eq(projects.id, task.projectId))
    : [];
  const identifier = taskIdentifier(project?.key, task.taskNumber);
  const summary = identifier ? `${identifier}: ${task.title}` : task.title;
  await notify({
    userId: assigneeId,
    kind: 'assigned',
    summary,
    targetType: 'task',
    targetId: task.id,
    actorId: actor.id,
  });

  // Assignment access does not grant permission to contact someone in a DM.
  if (!(await messagingState(actor.id, assigneeId)).canMessage) return;
  const { id: conversationId } = await findOrCreateDirectConversation(
    actor.id,
    assigneeId,
  );
  const [message] = await db
    .insert(messages)
    .values({
      id: uuidv7(),
      conversationId,
      senderUserId: actor.id,
      senderKind: 'human',
      content: `${actor.name} assigned ${summary}`,
      taskId: task.id,
    })
    .returning();
  await db
    .insert(messageReceipts)
    .values({ id: uuidv7(), messageId: message.id, userId: assigneeId });
  const event = {
    type: 'message',
    conversationId,
    message: {
      ...message,
      authorHandle: actor.handle,
      authorName: actor.name,
      authorAvatarUrl: actor.avatarUrl,
    },
  };
  afterDatabaseCommit(() => {
    notifyUser(assigneeId, event);
    notifyUser(actor.id, event);
  });
}
