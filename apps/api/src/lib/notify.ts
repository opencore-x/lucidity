import { uuidv7 } from 'uuidv7';
import { db } from './db.js';
import { notifications } from '@lucidity/db';
import type { NotificationKind, NotificationTarget } from '@lucidity/shared';

type Notify = {
  /** Who should see this. Silently skipped when it's the person who caused it. */
  userId: string;
  kind: NotificationKind;
  summary: string;
  targetType: NotificationTarget;
  targetId: string;
  commentId?: string;
  /** Who did it. Null for Lucid. */
  actorId?: string | null;
};

/**
 * Write a notification, unless it's about something you did yourself.
 *
 * The self-skip is here rather than at each call site because forgetting it is
 * invisible in review and obvious in use: the feed fills with your own actions
 * and people stop reading it inside a week, which loses the ones that mattered.
 * Same rule `message_receipts` follows by giving the sender no row.
 *
 * Never throws. A notification is a side effect of something that already
 * succeeded — failing an assignment because its feed row didn't write would be
 * the tail wagging the dog. Failures are logged and dropped.
 */
export async function notify(input: Notify): Promise<void> {
  if (input.actorId && input.actorId === input.userId) return;
  try {
    await db.insert(notifications).values({
      id: uuidv7(),
      userId: input.userId,
      kind: input.kind,
      summary: input.summary,
      targetType: input.targetType,
      targetId: input.targetId,
      commentId: input.commentId,
      actorId: input.actorId ?? null,
    });
  } catch (e) {
    console.error('[notify] could not write notification', e);
  }
}

/** Several recipients, one event. Deduplicated — a person watching a thing two
 *  ways still gets told once. */
export async function notifyAll(
  userIds: readonly string[],
  input: Omit<Notify, 'userId'>,
): Promise<void> {
  const unique = [...new Set(userIds)];
  await Promise.all(unique.map((userId) => notify({ ...input, userId })));
}
