import { reminderDeliveries, reminderDevices, tasks, taskOccurrences, notifications, commentMentions, webhookAutomations, eq, and, isNull, sql } from '@lucidity/db';
import { TASK_REMINDER_CATEGORY } from '@lucidity/shared';
import { db } from './db.js';
import { assertTaskAccess } from './authz.js';
import { isAppError } from './errors.js';
import { startTaskWorker } from './taskWorkers.js';
import { assertSocialContact } from './messagingSafety.js';
import { dispatchFollowup, followupCandidates, queueDueFollowups } from './followupDelivery.js';

type Ticket = { status: 'ok'; id: string } | { status: 'error'; details?: { error?: string } };
type Receipt = { status: 'ok' | 'error'; details?: { error?: string } };
export type ReminderTransport = {
  send: (message: Record<string, unknown>) => Promise<Ticket>;
  receipts: (ids: string[]) => Promise<Record<string, Receipt>>;
};
async function expoRequest(path: string, body: unknown) {
  const response = await fetch(`https://exp.host/--/api/v2/push/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json',
      ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Expo HTTP ${response.status}`);
  return response.json() as Promise<{ data: unknown }>;
}
const expoTransport: ReminderTransport = {
  send: async (message) => (await expoRequest('send', message)).data as Ticket,
  receipts: async (ids) => (await expoRequest('getReceipts', { ids })).data as Record<string, Receipt>,
};

// Share eligibility between delivery and scheduling so an ineligible reminder
// cannot repeatedly wake the worker for work it will never send.
const reminderCandidates = sql`
    SELECT d.id AS device_id, t.id AS task_id, o.id AS occurrence_id,
      coalesce(o.id::text, t.id::text) || '@' || extract(epoch FROM r.at)::text AS delivery_key, r.at AS scheduled_at
    FROM tasks t
    LEFT JOIN task_occurrences o ON o.task_id = t.id AND o.version = t.recurrence_version
      AND t.recurring_frequency IS NOT NULL AND o.state = 'pending'
    JOIN reminder_devices d ON d.user_id = coalesce(t.assignee_id, t.user_id) AND NOT d.disabled
    CROSS JOIN LATERAL (SELECT CASE WHEN t.recurring_frequency IS NULL THEN t.reminder_at AT TIME ZONE 'UTC' ELSE o.reminder_at END AS at,
      CASE WHEN t.recurring_frequency IS NULL THEN t.reminder_updated_at ELSE greatest(o.reminder_updated_at, t.reminder_updated_at) END AS changed) r
    WHERE t.deleted_at IS NULL AND (t.recurring_frequency IS NOT NULL OR t.status <> 'completed')
      AND r.at >= now() - interval '1 hour' AND r.at >= r.changed`;

export async function queueDueReminders(): Promise<void> {
  // Queue at most an hour late after a restart. Creation/edit/Undo timestamps prevent
  // turning a past date into a new alert. The unique key deduplicates replicas and sweeps.
  await db.execute(sql`INSERT INTO reminder_deliveries(device_id, task_id, occurrence_id, delivery_key, scheduled_at)
    SELECT * FROM (${reminderCandidates}) candidates WHERE scheduled_at <= now()
    ON CONFLICT(device_id, delivery_key) DO NOTHING`);
}

/** Tests inject a transport; no test makes an outbound push request. */
export async function runReminderSweep(transport: ReminderTransport = expoTransport, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await queueDueReminders();
  await queueDueFollowups();
  for (let i = 0; i < 20 && !signal?.aborted; i++) {
    const claimed = await db.execute(sql`UPDATE reminder_deliveries SET state = 'leased', attempts = attempts + 1,
      lease_until = now() + interval '1 minute' WHERE id = (
        SELECT id FROM reminder_deliveries WHERE (state = 'pending' OR (state = 'leased' AND lease_until < now()))
          AND next_attempt_at <= now() ORDER BY scheduled_at, id FOR UPDATE SKIP LOCKED LIMIT 1
      ) RETURNING id`);
    if (!claimed.rows.length) break;
    const id = String(claimed.rows[0]!.id);
    const [job] = await db.select().from(reminderDeliveries).where(eq(reminderDeliveries.id, id));
    if (!job) continue;
    if (job.followupId) {
      await dispatchFollowup(job.id, (current, device, payload) => deliverReminder(current, device, payload, transport));
      continue;
    }
    const [device] = await db.select().from(reminderDevices).where(eq(reminderDevices.id, job.deviceId));
    if (job.notificationId && !job.taskId) {
      const [alert] = device && !device.disabled && job.scheduledAt.getTime() > Date.now() - 3600_000
        ? await db.select({ id: notifications.id }).from(notifications)
          .innerJoin(webhookAutomations, eq(notifications.targetId, webhookAutomations.id))
          .where(and(eq(notifications.id, job.notificationId), eq(notifications.userId, device.userId),
            eq(notifications.kind, 'webhook'), eq(notifications.targetType, 'automation'), isNull(notifications.readAt),
            eq(webhookAutomations.userId, device.userId), eq(webhookAutomations.enabled, true), eq(webhookAutomations.push, true)))
        : [];
      if (alert && device) await deliverReminder(job, device, {
        title: 'Lucidity automation',
        body: 'You have a new alert in Activity.',
        channelId: 'automation-alerts',
        data: { kind: 'webhook-automation', accountId: device.userId },
      }, transport);
      else await db.update(reminderDeliveries).set({ state: 'cancelled', leaseUntil: null }).where(eq(reminderDeliveries.id, id));
      continue;
    }
    const [task] = job.taskId ? await db.select().from(tasks).where(eq(tasks.id, job.taskId)) : [];
    const [occurrence] = job.occurrenceId
      ? await db.select().from(taskOccurrences).where(eq(taskOccurrences.id, job.occurrenceId)) : [];
    let authorized = false;
    if (device && task) {
      try { await assertTaskAccess(device.userId, task, 'read'); authorized = true; } catch (error) { if (!isAppError(error)) throw error; }
    }
    const at = task?.recurringFrequency ? occurrence?.reminderAt : task?.reminderAt;
    const changedAt = task?.recurringFrequency ? Math.max(occurrence?.reminderUpdatedAt.getTime() ?? Infinity, task.reminderUpdatedAt.getTime()) : task?.reminderUpdatedAt.getTime() ?? Infinity;
    const mention = job.notificationId && device && task && authorized
      ? await unreadMention(job.notificationId, device.userId, task.id) : null;
    const eligible = job.notificationId
      ? mention && device && !device.disabled && task && !task.deletedAt && job.scheduledAt.getTime() > Date.now() - 3600_000
      : authorized && device && !device.disabled && task && !task.deletedAt
      && device.userId === (task.assigneeId ?? task.userId)
      && at?.getTime() === job.scheduledAt.getTime() && changedAt <= job.scheduledAt.getTime()
      && (job.occurrenceId ? occurrence?.state === 'pending' && occurrence.version === task.recurrenceVersion && !!task.recurringFrequency : !task.recurringFrequency && task.status !== 'completed')
      && job.scheduledAt.getTime() > Date.now() - 3600_000;
    if (!eligible) {
      await db.update(reminderDeliveries).set({ state: 'cancelled', leaseUntil: null }).where(eq(reminderDeliveries.id, id));
      continue;
    }
    await deliverReminder(job, device, {
      title: mention ? 'Lucidity mention' : 'Lucidity reminder',
      // Keep source content out of a queued push after an offline account switch.
      body: mention ? 'Someone mentioned you in a task comment.' : 'You have a task reminder.',
      channelId: mention ? 'task-mentions' : 'task-reminders',
      // Complete and Snooze act on this reminder time, for this account only.
      ...(mention ? {} : { categoryId: TASK_REMINDER_CATEGORY }),
      data: { taskId: task.id, occurrenceId: job.occurrenceId, deliveryId: id,
        ...(mention ? { commentId: mention.commentId, notificationId: mention.id }
          : { reminderAt: job.scheduledAt.toISOString(), accountId: device.userId }) },
    }, transport);
  }
  if (!signal?.aborted) await checkReminderReceipts(transport);
}

async function deliverReminder(job: typeof reminderDeliveries.$inferSelect, device: typeof reminderDevices.$inferSelect,
  payload: Record<string, unknown>, transport: ReminderTransport): Promise<boolean> {
  try {
    const ticket = await transport.send({ ...payload, to: device.pushToken, sound: 'default',
      expiration: Math.floor(job.scheduledAt.getTime() / 1000) + 3600 });
    if (ticket?.status === 'ok' && typeof ticket.id === 'string') {
      await db.update(reminderDeliveries).set({ state: 'sent', ticketId: ticket.id, tokenUsed: device.pushToken,
        sentAt: new Date(), receiptStatus: 'pending', leaseUntil: null, lastError: null }).where(eq(reminderDeliveries.id, job.id));
      return true;
    }
    const code = ticket?.status === 'error' ? ticket.details?.error : 'InvalidResponse';
    if (code === 'DeviceNotRegistered') await disableToken(device.id, device.pushToken);
    if (code === 'MessageRateExceeded' || code === 'InvalidResponse') throw new Error(code);
    await db.update(reminderDeliveries).set({ state: 'failed', lastError: code ?? 'PushRejected', leaseUntil: null }).where(eq(reminderDeliveries.id, job.id));
  } catch {
    // A provider may accept a request whose response is lost. Transport retries are at-least-once.
    await db.update(reminderDeliveries).set({ state: job.attempts >= 8 ? 'failed' : 'pending',
      nextAttemptAt: new Date(Date.now() + Math.min(900, 2 ** job.attempts * 10) * 1000),
      leaseUntil: null, lastError: 'Delivery request failed; retry scheduled' }).where(eq(reminderDeliveries.id, job.id));
  }
  return false;
}

/** Opening the comment, deleting it, removing the mention, or losing access cancels an unsent alert. */
async function unreadMention(notificationId: string, userId: string, taskId: string) {
  const [notification] = await db.select().from(notifications).where(and(
    eq(notifications.id, notificationId), eq(notifications.userId, userId),
    eq(notifications.targetId, taskId), eq(notifications.targetType, 'task'),
    eq(notifications.kind, 'mentioned'), sql`${notifications.readAt} IS NULL`,
  ));
  if (!notification?.commentId || !notification.actorId) return null;
  const [mention] = await db.select({ id: commentMentions.id }).from(commentMentions).where(and(
    eq(commentMentions.commentId, notification.commentId), eq(commentMentions.userId, userId), eq(commentMentions.active, true),
  ));
  if (!mention) return null;
  try { await assertSocialContact(notification.actorId, userId); }
  catch (error) { if (isAppError(error)) return null; throw error; }
  return notification;
}

async function disableToken(id: string, token: string) {
  await db.update(reminderDevices).set({ disabled: true }).where(and(eq(reminderDevices.id, id), eq(reminderDevices.pushToken, token)));
}
export async function checkReminderReceipts(transport: ReminderTransport): Promise<void> {
  const jobs = await db.select().from(reminderDeliveries).where(sql`state = 'sent' AND receipt_status = 'pending'
    AND sent_at < now() - interval '15 minutes' AND (receipt_checked_at IS NULL OR receipt_checked_at < now() - interval '15 minutes')`).limit(100);
  if (!jobs.length) return;
  const receipts = await transport.receipts(jobs.map((job) => job.ticketId!));
  for (const job of jobs) {
    const receipt = receipts[job.ticketId!];
    const status = receipt?.status === 'ok' ? 'provider_accepted' : receipt?.status === 'error' ? 'failed'
      : job.sentAt!.getTime() < Date.now() - 86400_000 ? 'unknown' : 'pending';
    if (receipt?.details?.error === 'DeviceNotRegistered' && job.tokenUsed) await disableToken(job.deviceId, job.tokenUsed);
    await db.update(reminderDeliveries).set({ receiptStatus: status, receiptCheckedAt: new Date(),
      lastError: receipt?.details?.error ?? (status === 'unknown' ? 'Provider receipt unavailable' : null) }).where(eq(reminderDeliveries.id, job.id));
  }
}

export async function nextReminderAt(): Promise<number | null> {
  const result = await db.execute(sql`
    SELECT extract(epoch FROM min(at)) * 1000 AS next_at FROM (
      SELECT scheduled_at AS at FROM (${reminderCandidates}) candidates
      WHERE NOT EXISTS (SELECT 1 FROM reminder_deliveries d
        WHERE d.device_id = candidates.device_id AND d.delivery_key = candidates.delivery_key)
      UNION ALL
      SELECT scheduled_at AS at FROM (${followupCandidates}) candidates
      WHERE NOT EXISTS (SELECT 1 FROM reminder_deliveries d
        WHERE d.device_id = candidates.device_id AND d.delivery_key = candidates.delivery_key)
      UNION ALL
      SELECT scheduled_at + interval '1 hour' FROM lucid_followups WHERE state = 'scheduled'
      UNION ALL
      SELECT greatest(next_attempt_at, CASE WHEN state = 'leased' THEN lease_until END)
        FROM reminder_deliveries WHERE state IN ('pending', 'leased')
      UNION ALL
      SELECT greatest(sent_at + interval '15 minutes', receipt_checked_at + interval '15 minutes')
        FROM reminder_deliveries WHERE state = 'sent' AND receipt_status = 'pending'
    ) deadlines
  `);
  const at = result.rows[0]?.next_at;
  return at == null ? null : Number(at);
}

export function startReminderWorker() {
  if (process.env.REMINDER_PUSH_ENABLED !== 'true') return () => {};
  return startTaskWorker({
    run: async signal => {
      await runReminderSweep(expoTransport, signal);
      return signal.aborted ? null : nextReminderAt();
    },
    onError: error => { console.error('Reminder sweep failed', error); },
  });
}
