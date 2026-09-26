import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';
import type { ReminderTransport } from '../lib/reminderDelivery.js';

describe('server reminder delivery', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, deviceId: string;
  let messages: Record<string, unknown>[];
  const transport: ReminderTransport = {
    send: async (message) => { messages.push(message); return { status: 'ok', id: `ticket-${messages.length}` }; },
    receipts: async (ids) => Object.fromEntries(ids.map((id) => [id, { status: 'ok' as const }])),
  };
  beforeEach(async () => {
    setTestEnv(); process.env.REMINDER_PUSH_ENABLED = 'true';
    const { createApp } = await import('../app.js'); const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    const app = createApp().app; alice = as(app, ALICE); bob = as(app, BOB);
    deviceId = uuidv7(); messages = [];
    assert.equal((await alice('PUT', `/api/reminder-devices/${deviceId}`, { pushToken: 'ExpoPushToken[synthetic]', appId: 'com.lucidity.app.dev' })).status, 200);
  });
  const dueTask = async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Private birthday title', reminderAt: new Date(Date.now() + 30000).toISOString() })).body;
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    // Synthetic past delivery time, preserving an earlier reminder-edit timestamp.
    await db.execute(sql`UPDATE tasks SET reminder_at = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = ${task.id}`);
    await db.execute(sql`UPDATE tasks SET reminder_updated_at = now() - interval '1 minute' WHERE id = ${task.id}`);
    return task;
  };
  test('concurrent sweeps send one application job, keep content out of the push, and check provider receipts', async () => {
    const task = await dueTask();
    const { runReminderSweep, checkReminderReceipts } = await import('../lib/reminderDelivery.js');
    await Promise.all([runReminderSweep(transport), runReminderSweep(transport)]);
    assert.equal(messages.length, 1);
    assert.equal((messages[0]!.data as { taskId: string }).taskId, task.id);
    assert.ok(!JSON.stringify(messages[0]).includes(task.title));
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    await db.execute(sql`UPDATE reminder_deliveries SET sent_at = now() - interval '16 minutes'`);
    await checkReminderReceipts(transport);
    const rows = await db.execute(sql`SELECT state, receipt_status FROM reminder_deliveries`);
    assert.deepEqual(rows.rows, [{ state: 'sent', receipt_status: 'provider_accepted' }]);
    await runReminderSweep(transport); assert.equal(messages.length, 1);
  });
  test('a queued reminder is cancelled after completion or a device account switch', async () => {
    const task = await dueTask(); const { queueDueReminders, runReminderSweep } = await import('../lib/reminderDelivery.js');
    await queueDueReminders();
    await alice('PATCH', `/api/tasks/${task.id}/complete`, { state: 'completed' });
    await runReminderSweep(transport); assert.equal(messages.length, 0);
    await dueTask(); await queueDueReminders();
    assert.equal((await bob('PUT', `/api/reminder-devices/${uuidv7()}`, { pushToken: 'ExpoPushToken[synthetic]', appId: 'com.lucidity.app.dev' })).body.id, deviceId);
    await runReminderSweep(transport); assert.equal(messages.length, 0);
  });
  test('a reopened past reminder does not replay, and deletion/disabled devices are excluded', async () => {
    const task = await dueTask();
    await alice('PATCH', `/api/tasks/${task.id}/complete`, { state: 'completed' });
    await alice('PATCH', `/api/tasks/${task.id}/complete`, { state: 'pending' });
    const { runReminderSweep } = await import('../lib/reminderDelivery.js');
    await runReminderSweep(transport); assert.equal(messages.length, 0);
    const deleted = await dueTask(); await alice('DELETE', `/api/tasks/${deleted.id}`);
    await runReminderSweep(transport); assert.equal(messages.length, 0);
    await dueTask(); await alice('DELETE', `/api/reminder-devices/${deviceId}`);
    await runReminderSweep(transport); assert.equal(messages.length, 0);
  });

  test('invalid devices stop receiving pushes; temporary failures back off', async () => {
    await dueTask(); const { runReminderSweep } = await import('../lib/reminderDelivery.js');
    await runReminderSweep({ ...transport, send: async () => { throw new Error('Synthetic network failure'); } });
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    const pending = await db.execute(sql`SELECT state, attempts, next_attempt_at > now() AS backed_off FROM reminder_deliveries`);
    assert.deepEqual(pending.rows, [{ state: 'pending', attempts: 1, backed_off: true }]);
    await db.execute(sql`UPDATE reminder_deliveries SET next_attempt_at = now()`);
    await runReminderSweep({ ...transport, send: async () => ({ status: 'error', details: { error: 'DeviceNotRegistered' } }) });
    const disabled = await db.execute(sql`SELECT disabled FROM reminder_devices`);
    assert.equal(disabled.rows[0]?.disabled, true);
  });

  test('a later birthday reminder can deliver while an earlier occurrence is still unfinished', async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Synthetic annual reminder', dueDate: '2027-09-25',
      recurringFrequency: 'yearly', recurrenceTimeZone: 'Asia/Kolkata', recurringReminder: { daysBefore: 1, time: '22:00' } })).body;
    const rows = (await alice('GET', `/api/tasks/${task.id}/occurrences`)).body.occurrences;
    const next = rows.find((o: any) => o.scheduledDate === '2028-09-25');
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    await db.execute(sql`UPDATE task_occurrences SET reminder_at = now() - interval '1 second' WHERE id = ${next.id}`);
    await db.execute(sql`UPDATE task_occurrences SET reminder_updated_at = now() - interval '1 minute' WHERE id = ${next.id}`);
    await db.execute(sql`UPDATE tasks SET reminder_updated_at = now() - interval '1 minute' WHERE id = ${task.id}`);
    const { runReminderSweep } = await import('../lib/reminderDelivery.js'); await runReminderSweep(transport);
    assert.equal(messages.length, 1);
    assert.equal((messages[0]!.data as { occurrenceId: string }).occurrenceId, next.id);
    const earlier = await alice('GET', `/api/tasks/${task.id}/occurrences/${task.currentOccurrenceId}`);
    assert.equal(earlier.body.state, 'pending');
  });
});
