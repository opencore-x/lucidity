import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { TASK_REMINDER_CATEGORY, taskSyncRequest } from '@lucidity/shared';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';
import type { ReminderTransport } from '../lib/reminderDelivery.js';
import type { Hono } from 'hono';

type Push = { categoryId?: string; data: { taskId: string; occurrenceId: string | null; reminderAt: string; accountId: string } };

describe('reminder notification actions', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: Hono, alice: ReturnType<typeof as>, bob: ReturnType<typeof as>;
  let messages: Push[];
  const transport: ReminderTransport = {
    send: async (message) => { messages.push(message as unknown as Push); return { status: 'ok', id: `ticket-${messages.length}` }; },
    receipts: async () => ({}),
  };
  beforeEach(async () => {
    setTestEnv(); process.env.REMINDER_PUSH_ENABLED = 'true';
    const { createApp } = await import('../app.js'); const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    app = createApp().app; alice = as(app, ALICE); bob = as(app, BOB); messages = [];
    assert.equal((await alice('PUT', `/api/reminder-devices/${uuidv7()}`, { pushToken: 'ExpoPushToken[actions]', appId: 'com.lucidity.app.dev' })).status, 200);
  });

  const database = async () => ({ ...(await import('../lib/db.js')), ...(await import('@lucidity/db')) });
  const sweep = async () => (await import('../lib/reminderDelivery.js')).runReminderSweep(transport);
  /** Move a saved reminder into the past without it looking like a new edit. */
  const dueTask = async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Synthetic one-time', reminderAt: new Date(Date.now() + 30_000).toISOString() })).body;
    const { db, sql } = await database();
    await db.execute(sql`UPDATE tasks SET reminder_at = (now() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = ${task.id}`);
    await db.execute(sql`UPDATE tasks SET reminder_updated_at = now() - interval '1 minute' WHERE id = ${task.id}`);
    await sweep();
    return task;
  };
  /** A later occurrence is notified while the series still points at an earlier one. */
  const dueOccurrence = async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Synthetic yearly', dueDate: '2027-09-25',
      recurringFrequency: 'yearly', recurrenceTimeZone: 'UTC', recurringReminder: { daysBefore: 1, time: '22:00' } })).body;
    const rows = (await alice('GET', `/api/tasks/${task.id}/occurrences`)).body.occurrences;
    const later = rows.find((row: { id: string }) => row.id !== task.currentOccurrenceId);
    const { db, sql } = await database();
    await db.execute(sql`UPDATE task_occurrences SET reminder_at = date_trunc('milliseconds', now() - interval '1 second') WHERE id = ${later.id}`);
    await db.execute(sql`UPDATE task_occurrences SET reminder_updated_at = now() - interval '1 minute' WHERE id = ${later.id}`);
    await db.execute(sql`UPDATE tasks SET reminder_updated_at = now() - interval '1 minute' WHERE id = ${task.id}`);
    await sweep();
    return { task, occurrenceId: later.id as string };
  };
  const occurrence = async (taskId: string, id: string) => (await alice('GET', `/api/tasks/${taskId}/occurrences/${id}`)).body;
  const later = () => new Date(Date.now() + 3600_000).toISOString();
  const events = async (taskId: string) => {
    const { db, sql } = await database();
    return Number((await db.execute(sql`SELECT count(*) AS total FROM task_events WHERE task_id = ${taskId}`)).rows[0]!.total);
  };

  test('a task reminder push carries the buttons, the notified time and the recipient', async () => {
    const task = await dueTask();
    assert.equal(messages.length, 1);
    assert.equal(messages[0]!.categoryId, TASK_REMINDER_CATEGORY);
    assert.equal(messages[0]!.data.accountId, ALICE.id);
    assert.equal(messages[0]!.data.reminderAt, new Date((await alice('GET', `/api/tasks/${task.id}`)).body.reminderAt).toISOString());
  });

  test('snooze moves a one-time reminder once and delivers it again', async () => {
    const task = await dueTask();
    const { reminderAt: from } = messages[0]!.data; const until = later();
    const before = await events(task.id);
    const first = await alice('POST', `/api/tasks/${task.id}/reminder/snooze`, { from, until });
    assert.equal(first.status, 200);
    assert.equal(new Date(first.body.reminderAt).toISOString(), until);
    assert.equal((await alice('POST', `/api/tasks/${task.id}/reminder/snooze`, { from, until })).status, 200);
    assert.equal(await events(task.id), before + 1, 'the retry records no second edit');
    const { nextReminderAt } = await import('../lib/reminderDelivery.js');
    const { db, sql } = await database();
    await db.execute(sql`UPDATE reminder_deliveries SET receipt_status = 'provider_accepted'`);
    assert.equal(await nextReminderAt(), Date.parse(until));
  });

  test('a stale notification cannot overwrite a newer reminder or revive a finished task', async () => {
    const task = await dueTask();
    const { reminderAt: from } = messages[0]!.data;
    const edited = new Date(Date.now() + 7200_000).toISOString();
    await alice('PATCH', `/api/tasks/${task.id}`, { reminderAt: edited });
    const stale = await alice('POST', `/api/tasks/${task.id}/reminder/snooze`, { from, until: later() });
    assert.deepEqual([stale.status, stale.body.code], [409, 'REMINDER_CHANGED']);
    assert.equal(new Date((await alice('GET', `/api/tasks/${task.id}`)).body.reminderAt).toISOString(), edited);
    await alice('PATCH', `/api/tasks/${task.id}/complete`, { state: 'completed' });
    const done = await alice('POST', `/api/tasks/${task.id}/reminder/snooze`, { from: edited, until: later() });
    assert.deepEqual([done.status, done.body.code], [409, 'REMINDER_DONE']);
  });

  test('a snooze time that already passed is refused', async () => {
    const task = await dueTask();
    const { reminderAt: from } = messages[0]!.data;
    const result = await alice('POST', `/api/tasks/${task.id}/reminder/snooze`, { from, until: new Date(Date.now() - 1000).toISOString() });
    assert.deepEqual([result.status, result.body.code], [409, 'SNOOZE_EXPIRED']);
  });

  test('snooze moves only the notified occurrence of a repeating task', async () => {
    const { task, occurrenceId } = await dueOccurrence();
    const push = messages[0]!.data; const until = later();
    assert.equal(push.occurrenceId, occurrenceId);
    const current = await occurrence(task.id, task.currentOccurrenceId);
    assert.equal((await alice('POST', `/api/tasks/${task.id}/reminder/snooze`, { occurrenceId, from: push.reminderAt, until })).status, 200);
    assert.equal(new Date((await occurrence(task.id, occurrenceId)).reminderAt).toISOString(), until);
    assert.equal((await occurrence(task.id, task.currentOccurrenceId)).reminderAt, current.reminderAt);
    const missing = await alice('POST', `/api/tasks/${task.id}/reminder/snooze`, { from: push.reminderAt, until });
    assert.deepEqual([missing.status, missing.body.code], [409, 'REMINDER_CHANGED']);
  });

  test('snoozing the current occurrence shows on the series too', async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Synthetic daily', dueDate: '2027-09-25',
      recurringFrequency: 'daily', recurrenceTimeZone: 'UTC', recurringReminder: { daysBefore: 0, time: '09:00' } })).body;
    const current = await occurrence(task.id, task.currentOccurrenceId);
    const until = later();
    const result = await alice('POST', `/api/tasks/${task.id}/reminder/snooze`,
      { occurrenceId: current.id, from: new Date(current.reminderAt).toISOString(), until });
    assert.equal(result.status, 200);
    assert.equal(new Date(result.body.reminderAt).toISOString(), until);
  });

  test('another account cannot snooze or complete the reminder', async () => {
    const task = await dueTask();
    const { reminderAt: from } = messages[0]!.data;
    assert.notEqual((await bob('POST', `/api/tasks/${task.id}/reminder/snooze`, { from, until: later() })).status, 200);
    assert.notEqual((await bob('PATCH', `/api/tasks/${task.id}/complete`, { state: 'completed' })).status, 200);
    assert.equal((await alice('GET', `/api/tasks/${task.id}`)).body.status, 'pending');
  });

  test('neither button changes a task in Trash', async () => {
    const task = await dueTask();
    const { reminderAt: from } = messages[0]!.data;
    await alice('DELETE', `/api/tasks/${task.id}`);
    const completed = await alice('PATCH', `/api/tasks/${task.id}/complete`, { state: 'completed' });
    const snoozed = await alice('POST', `/api/tasks/${task.id}/reminder/snooze`, { from, until: later() });
    // The phone reads a 4xx as a definite refusal.
    for (const { status } of [completed, snoozed]) assert.ok(status >= 400 && status < 500, `got ${status}`);
  });

  test('a repeated Complete upload does not complete a reopened occurrence again', async () => {
    const { task, occurrenceId } = await dueOccurrence();
    const { path, method, body, headers } = taskSyncRequest({ version: 1, operationId: '5b0f7c1a-2d3e-8f40-9a1b-0c2d3e4f5a6b',
      action: { kind: 'complete', taskId: task.id, state: 'completed', occurrenceId } });
    const send = () => app.request(path, { method, body, headers: { ...headers,
      Authorization: `Bearer ${ALICE.key}`, 'Content-Type': 'application/json' } });
    assert.equal((await send()).status, 200);
    assert.equal((await occurrence(task.id, occurrenceId)).state, 'completed');
    assert.equal((await occurrence(task.id, task.currentOccurrenceId)).state, 'pending');
    await alice('PATCH', `/api/tasks/${task.id}/occurrences/${occurrenceId}`, { state: 'pending' });
    assert.equal((await send()).status, 200);
    assert.equal((await occurrence(task.id, occurrenceId)).state, 'pending');
  });
});
