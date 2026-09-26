import { reminderDeliveries, reminderDevices, tasks, taskOccurrences, eq, and, sql } from '@lucidity/db';
import { db } from './db.js';
import { assertTaskAccess } from './authz.js';
import { isAppError } from './errors.js';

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

export async function queueDueReminders(): Promise<void> {
  // Queue at most an hour late after a restart. Creation/edit/Undo timestamps prevent
  // turning a past date into a new alert. The unique key deduplicates replicas and sweeps.
  await db.execute(sql`INSERT INTO reminder_deliveries(device_id, task_id, occurrence_id, delivery_key, scheduled_at)
    SELECT d.id, t.id, o.id, coalesce(o.id::text, t.id::text) || '@' || extract(epoch FROM r.at)::text, r.at
    FROM tasks t
    LEFT JOIN task_occurrences o ON o.task_id = t.id AND o.version = t.recurrence_version
      AND t.recurring_frequency IS NOT NULL AND o.state = 'pending'
    JOIN reminder_devices d ON d.user_id = coalesce(t.assignee_id, t.user_id) AND NOT d.disabled
    CROSS JOIN LATERAL (SELECT CASE WHEN t.recurring_frequency IS NULL THEN t.reminder_at AT TIME ZONE 'UTC' ELSE o.reminder_at END AS at,
      CASE WHEN t.recurring_frequency IS NULL THEN t.reminder_updated_at ELSE greatest(o.reminder_updated_at, t.reminder_updated_at) END AS changed) r
    WHERE t.deleted_at IS NULL AND (t.recurring_frequency IS NOT NULL OR t.status <> 'completed')
      AND r.at <= now() AND r.at >= now() - interval '1 hour' AND r.at >= r.changed
    ON CONFLICT(device_id, delivery_key) DO NOTHING`);
}

/** Tests inject a transport; no test makes an outbound push request. */
export async function runReminderSweep(transport: ReminderTransport = expoTransport): Promise<void> {
  await queueDueReminders();
  for (let i = 0; i < 20; i++) {
    const claimed = await db.execute(sql`UPDATE reminder_deliveries SET state = 'leased', attempts = attempts + 1,
      lease_until = now() + interval '1 minute' WHERE id = (
        SELECT id FROM reminder_deliveries WHERE (state = 'pending' OR (state = 'leased' AND lease_until < now()))
          AND next_attempt_at <= now() ORDER BY scheduled_at, id FOR UPDATE SKIP LOCKED LIMIT 1
      ) RETURNING id`);
    if (!claimed.rows.length) break;
    const id = String(claimed.rows[0]!.id);
    const [job] = await db.select().from(reminderDeliveries).where(eq(reminderDeliveries.id, id));
    const [device] = await db.select().from(reminderDevices).where(eq(reminderDevices.id, job.deviceId));
    const [task] = await db.select().from(tasks).where(eq(tasks.id, job.taskId));
    const [occurrence] = job.occurrenceId
      ? await db.select().from(taskOccurrences).where(eq(taskOccurrences.id, job.occurrenceId)) : [];
    let authorized = false;
    if (device && task) {
      try { await assertTaskAccess(device.userId, task, 'read'); authorized = true; } catch (error) { if (!isAppError(error)) throw error; }
    }
    const at = task?.recurringFrequency ? occurrence?.reminderAt : task?.reminderAt;
    const changedAt = task?.recurringFrequency ? Math.max(occurrence?.reminderUpdatedAt.getTime() ?? Infinity, task.reminderUpdatedAt.getTime()) : task?.reminderUpdatedAt.getTime() ?? Infinity;
    const eligible = authorized && device && !device.disabled && task && !task.deletedAt
      && device.userId === (task.assigneeId ?? task.userId)
      && at?.getTime() === job.scheduledAt.getTime() && changedAt <= job.scheduledAt.getTime()
      && (job.occurrenceId ? occurrence?.state === 'pending' && occurrence.version === task.recurrenceVersion && !!task.recurringFrequency : !task.recurringFrequency && task.status !== 'completed')
      && job.scheduledAt.getTime() > Date.now() - 3600_000;
    if (!eligible) {
      await db.update(reminderDeliveries).set({ state: 'cancelled', leaseUntil: null }).where(eq(reminderDeliveries.id, id));
      continue;
    }
    try {
      const ticket = await transport.send({ to: device.pushToken, sound: 'default', title: 'Lucidity reminder',
        // Keep task content out of a queued push after an offline sign-out/account switch.
        body: 'You have a task reminder.', channelId: 'task-reminders',
        expiration: Math.floor(job.scheduledAt.getTime() / 1000) + 3600,
        data: { taskId: task.id, occurrenceId: job.occurrenceId, deliveryId: id },
      });
      if (ticket?.status === 'ok' && typeof ticket.id === 'string') {
        await db.update(reminderDeliveries).set({ state: 'sent', ticketId: ticket.id, tokenUsed: device.pushToken,
          sentAt: new Date(), receiptStatus: 'pending', leaseUntil: null, lastError: null }).where(eq(reminderDeliveries.id, id));
      } else {
        const code = ticket?.status === 'error' ? ticket.details?.error : 'InvalidResponse';
        if (code === 'DeviceNotRegistered') await disableToken(device.id, device.pushToken);
        if (code === 'MessageRateExceeded' || code === 'InvalidResponse') throw new Error(code);
        await db.update(reminderDeliveries).set({ state: 'failed', lastError: code ?? 'PushRejected', leaseUntil: null }).where(eq(reminderDeliveries.id, id));
      }
    } catch {
      // The provider can accept a request whose response is lost. The outbox prevents
      // application duplicates, but transport retries remain at-least-once delivery.
      await db.update(reminderDeliveries).set({ state: job.attempts >= 8 ? 'failed' : 'pending',
        nextAttemptAt: new Date(Date.now() + Math.min(900, 2 ** job.attempts * 10) * 1000),
        leaseUntil: null, lastError: 'Delivery request failed; retry scheduled' }).where(eq(reminderDeliveries.id, id));
    }
  }
  await checkReminderReceipts(transport);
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

export function startReminderWorker(): () => void {
  if (process.env.REMINDER_PUSH_ENABLED !== 'true') return () => {};
  let stopped = false, running = false;
  const sweep = async () => {
    if (stopped || running) return;
    running = true;
    try { await runReminderSweep(); } catch (error) { console.error('Reminder sweep failed', error); }
    finally { running = false; }
  };
  const timer = setInterval(() => void sweep(), 15_000); timer.unref(); void sweep();
  return () => { stopped = true; clearInterval(timer); };
}
