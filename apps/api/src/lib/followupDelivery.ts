import {
  lucidFollowups,
  reminderDeliveries,
  reminderDevices,
  comments,
  messages,
  tasks,
  eq,
  and,
  sql,
} from '@lucidity/db';
import { FollowupConditionSchema, LucidSourceSchema } from '@lucidity/shared';
import { db, withDatabaseTransaction } from './db.js';
import {
  followupRun,
  followupSource,
  type FollowupRow,
} from './lucidFollowups.js';
import { assertSocialContact } from './messagingSafety.js';
import { createError, isAppError } from './errors.js';

const unavailable = () =>
  createError(
    'FOLLOWUP_UNAVAILABLE',
    'The source changed or is no longer available. Create a new reminder from an accessible message.',
    409,
  );
/** Recheck the saved source and explicit resolution evidence immediately before delivery. */
export async function eligibleFollowup(row: FollowupRow) {
  if (!['scheduled', 'delivered'].includes(row.state)) return false;
  try {
    const run = await followupRun(row);
    const source = LucidSourceSchema.parse(row.source);
    const target = await followupSource(run, source);
    if (target.revision !== row.sourceRevision) throw unavailable();
    const condition = FollowupConditionSchema.parse(row.condition);
    let evidence: string | null = null;
    if (condition.kind === 'task_completed') {
      if (source.kind !== 'comment' || condition.taskId !== source.taskId)
        throw unavailable();
      const [task] = await db
        .select()
        .from(tasks)
        .where(eq(tasks.id, condition.taskId));
      if (task?.status === 'completed') evidence = task.id;
    } else if (condition.kind === 'reply') {
      if (condition.userId !== row.userId)
        await assertSocialContact(
          row.userId,
          condition.userId,
          source.kind === 'message',
        );
      const [reply] =
        source.kind === 'comment'
          ? await db
              .select({ id: comments.id })
              .from(comments)
              .where(
                and(
                  eq(comments.taskId, source.taskId),
                  eq(comments.replyToId, source.commentId),
                  eq(comments.userId, condition.userId),
                  eq(comments.authorKind, 'human'),
                  sql`${comments.id} > ${source.commentId}::uuid`,
                ),
              )
              .limit(1)
          : await db
              .select({ id: messages.id })
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, source.conversationId),
                  eq(messages.replyToId, source.messageId),
                  eq(messages.senderUserId, condition.userId),
                  eq(messages.senderKind, 'human'),
                  sql`${messages.id} > ${source.messageId}::uuid`,
                ),
              )
              .limit(1);
      evidence = reply?.id ?? null;
    }
    if (evidence) {
      await db
        .update(lucidFollowups)
        .set({
          state: 'resolved',
          resolvedBy: evidence,
          detail:
            'Resolved by a linked reply or task completion. No reminder is needed.',
          updatedAt: new Date(),
        })
        .where(eq(lucidFollowups.id, row.id));
      return false;
    }
    return true;
  } catch (error) {
    if (!isAppError(error) || ![403, 404, 409].includes(error.statusCode))
      throw error;
    await db
      .update(lucidFollowups)
      .set({
        state: 'unavailable',
        detail: unavailable().message,
        updatedAt: new Date(),
      })
      .where(eq(lucidFollowups.id, row.id));
    return false;
  }
}

export const followupCandidates = sql`
  SELECT d.id AS device_id, f.id AS followup_id,
    'followup:' || f.id::text || ':' || f.revision::text AS delivery_key, f.scheduled_at
  FROM lucid_followups f JOIN reminder_devices d ON d.user_id = f.user_id AND NOT d.disabled
  WHERE f.state = 'scheduled' AND f.scheduled_at >= now() - interval '1 hour'`;

export async function queueDueFollowups() {
  await db.execute(sql`UPDATE lucid_followups SET state = 'expired', updated_at = now(),
    detail = 'The delivery window passed without a successful send. Choose a new time if this is still needed.'
    WHERE state = 'scheduled' AND scheduled_at < now() - interval '1 hour'`);
  await db.execute(sql`INSERT INTO reminder_deliveries(device_id, followup_id, delivery_key, scheduled_at)
    SELECT * FROM (${followupCandidates}) candidates WHERE scheduled_at <= now()
    ON CONFLICT(device_id, delivery_key) DO NOTHING`);
}

/** The same locks as source, permission, block and follow-up writes make the last check atomic with dispatch. */
export async function dispatchFollowup(
  jobId: string,
  send: (
    job: typeof reminderDeliveries.$inferSelect,
    device: typeof reminderDevices.$inferSelect,
    payload: Record<string, unknown>,
  ) => Promise<boolean>,
) {
  await withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT pg_advisory_xact_lock_shared(721439811123)`);
    await db.execute(sql`SELECT pg_advisory_xact_lock(746382019)`);
    const [job] = await db
      .select()
      .from(reminderDeliveries)
      .where(eq(reminderDeliveries.id, jobId));
    if (!job?.followupId || job.state !== 'leased') return;
    const [row] = await db
      .select()
      .from(lucidFollowups)
      .where(eq(lucidFollowups.id, job.followupId));
    const [device] = await db
      .select()
      .from(reminderDevices)
      .where(eq(reminderDevices.id, job.deviceId));
    const eligible =
      row &&
      device &&
      !device.disabled &&
      device.userId === row.userId &&
      job.deliveryKey === `followup:${row.id}:${row.revision}` &&
      job.scheduledAt.getTime() === row.scheduledAt?.getTime() &&
      job.scheduledAt.getTime() > Date.now() - 3600_000 &&
      (await eligibleFollowup(row));
    if (!eligible) {
      await db
        .update(reminderDeliveries)
        .set({ state: 'cancelled', leaseUntil: null })
        .where(eq(reminderDeliveries.id, jobId));
      return;
    }
    const sent = await send(job, device, {
      title: 'Lucidity reminder',
      body: 'You have a private follow-up to review.',
      channelId: 'task-reminders',
      data: { followupId: row.id, accountId: row.userId, deliveryId: job.id },
    });
    if (sent)
      await db
        .update(lucidFollowups)
        .set({
          state: 'delivered',
          updatedAt: new Date(),
          detail:
            'Sent to the notification provider. Delivery to your device depends on its connection and notification settings.',
        })
        .where(eq(lucidFollowups.id, row.id));
  });
}
