import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { TASK_SYNC_OPERATION_HEADER, parseTaskSyncAction } from '@lucidity/shared';
import {
  createReminderActions, reminderOperationId, reminderTarget,
  type ReminderActionDeps, type ReminderTarget,
} from './reminderActions';

const taskId = '01900000-0000-7000-8000-000000000001';
const occurrenceId = '3f0a2c1e-1111-4222-8333-944455556666';
const deliveryId = '3f0a2c1e-2222-4222-8333-944455556666';
const accountId = '01900000-0000-7000-8000-0000000000a1';
const reminderAt = '2026-12-07T09:00:00.000Z';
const push = { taskId, occurrenceId, deliveryId, reminderAt, accountId };

type Sent = { path: string; method?: string; headers: Record<string, string>; body: any };
const completeTarget = reminderTarget('complete', push)!;
const snoozeTarget = reminderTarget('snooze', push)!;

/** A server that acknowledges whatever it is asked, until a test says otherwise. */
function fixture(overrides: Partial<ReminderActionDeps> = {}) {
  const sent: Sent[] = [];
  const rescheduled: Date[] = [];
  let reply = async (request: Sent): Promise<Response> => request.path.endsWith('/snooze')
    ? Response.json({ id: taskId, title: 'Synthetic' })
    : Response.json({ operationId: request.headers[TASK_SYNC_OPERATION_HEADER], accepted: true });
  let time = Date.parse(reminderAt);
  const deps: ReminderActionDeps = {
    current: () => true,
    ownedBy: async () => true,
    local: null,
    fetch: async (path, init) => {
      const request = { path, method: init.method, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) };
      sent.push(request);
      return reply(request);
    },
    rescheduleLocal: async (_target, _task, until) => { rescheduled.push(until); },
    now: () => time,
    ...overrides,
  };
  return { deps, sent, rescheduled, run: createReminderActions(),
    setReply: (next: typeof reply) => { const previous = reply; reply = next; return previous; },
    advance: (ms: number) => { time += ms; } };
}

function localStore(task: { recurringFrequency: 'daily' | null } | null, hasOccurrence = true) {
  const completed: unknown[][] = [];
  return { completed, store: {
    find: async () => task,
    occurrence: async () => { if (!hasOccurrence) throw new Error('This occurrence is not available on this device.'); },
    complete: async (...args: unknown[]) => { completed.push(args); },
  } };
}

test('a button resolves to the notified occurrence, and anything incomplete resolves to nothing', () => {
  assert.deepEqual(completeTarget, { action: 'complete', key: deliveryId, taskId, occurrenceId, reminderAt, accountId, owner: undefined });
  const local = reminderTarget('snooze', { taskId, occurrenceId: null, reminderAt, owner: 'user_1' });
  assert.equal(local?.occurrenceId, undefined);
  assert.equal(local?.key, `${taskId}||${reminderAt}`);
  assert.equal(reminderTarget('expo.modules.notifications.actions.DEFAULT', push), null);
  assert.equal(reminderTarget('complete', { taskId, occurrenceId, deliveryId }), null, 'an older notification names no reminder time');
  assert.equal(reminderTarget('complete', { taskId, reminderAt }), null, 'no account to check');
});

test('each notification has one stable upload id', () => {
  assert.equal(reminderOperationId(deliveryId), reminderOperationId(deliveryId));
  assert.notEqual(reminderOperationId(deliveryId), reminderOperationId(`${deliveryId}x`));
  assert.ok(z.uuid().safeParse(reminderOperationId(deliveryId)).success);
});

test('Complete uploads that occurrence once, however often the tap is delivered', async () => {
  const f = fixture();
  const [first, second] = await Promise.all([f.run(completeTarget, f.deps), f.run(completeTarget, f.deps)]);
  assert.deepEqual(first, { ok: true, message: 'Completed' });
  assert.equal(second, null);
  assert.equal(await f.run(completeTarget, f.deps), null);
  assert.equal(f.sent.length, 1);
  const [request] = f.sent;
  assert.equal(request!.headers[TASK_SYNC_OPERATION_HEADER], reminderOperationId(deliveryId));
  assert.deepEqual(parseTaskSyncAction(request!.method!, request!.path, request!.body),
    { kind: 'complete', taskId, state: 'completed', occurrenceId });
});

test('an offline Complete never reports success, and the retry is the same upload', async () => {
  const f = fixture();
  const answer = f.setReply(async () => { throw new TypeError('Network request failed'); });
  const failed = await f.run(completeTarget, f.deps);
  assert.equal(failed?.ok, false);
  assert.deepEqual(failed && !failed.ok && [failed.title, failed.retry], ['Couldn’t confirm', true]);
  f.setReply(answer);
  assert.equal((await f.run(completeTarget, f.deps))?.ok, true);
  assert.equal(f.sent[0]!.headers[TASK_SYNC_OPERATION_HEADER], f.sent[1]!.headers[TASK_SYNC_OPERATION_HEADER]);
  assert.deepEqual(f.sent[0]!.body, f.sent[1]!.body);
});

test('a server error or an answer that is not an acknowledgement is not success', async () => {
  for (const response of [
    () => Response.json({ error: 'Internal error' }, { status: 500 }),
    () => Response.json({ id: taskId, status: 'completed' }),
    () => Response.json({ operationId: deliveryId, accepted: true }),
    () => new Response('<html>', { status: 200 }),
  ]) {
    const f = fixture(); f.setReply(async () => response());
    assert.equal((await f.run(completeTarget, f.deps))?.ok, false);
  }
});

test('a refusal says nothing changed and offers no retry', async () => {
  const f = fixture();
  f.setReply(async () => Response.json({ error: 'This occurrence was cancelled by a series edit' }, { status: 409 }));
  assert.deepEqual(await f.run(completeTarget, f.deps), { ok: false, title: 'Not completed', retry: false,
    message: 'This occurrence was cancelled by a series edit. Nothing was changed.' });
  f.setReply(async () => new Response('404 Not Found', { status: 404 }));
  assert.deepEqual(await f.run(snoozeTarget, f.deps), { ok: false, title: 'Not snoozed', retry: false,
    message: 'The server refused this (404). Nothing was changed.' });
});

test('another account, an unchecked account and an account switch all write nothing', async () => {
  const other = fixture({ ownedBy: async () => false });
  assert.equal((await other.run(completeTarget, other.deps))?.ok, false);
  const offline = fixture({ ownedBy: async () => { throw new Error('offline'); } });
  const unchecked = await offline.run(snoozeTarget, offline.deps);
  assert.deepEqual(unchecked && !unchecked.ok && [unchecked.title, unchecked.retry], ['Not snoozed', true]);
  const switched = fixture({ current: () => false });
  assert.equal(await switched.run(completeTarget, switched.deps), null);
  assert.equal(other.sent.length + offline.sent.length + switched.sent.length, 0);
});

test('saved tasks complete the exact occurrence on the phone and say it is only saved there', async () => {
  const { store, completed } = localStore({ recurringFrequency: 'daily' });
  const f = fixture({ local: store });
  assert.deepEqual(await f.run(completeTarget, f.deps), { ok: true, message: 'Completed, saved on this phone' });
  assert.equal(await f.run(completeTarget, f.deps), null);
  assert.deepEqual(completed, [[taskId, 'completed', occurrenceId]]);
  assert.equal(f.sent.length, 0);
});

test('a one-time reminder never completes the current occurrence of a task that now repeats', async () => {
  const { store, completed } = localStore({ recurringFrequency: 'daily' });
  const f = fixture({ local: store });
  const target = reminderTarget('complete', { ...push, occurrenceId: null })!;
  assert.equal((await f.run(target, f.deps))?.ok, false);
  assert.equal(completed.length + f.sent.length, 0);
});

test('an occurrence this phone has not downloaded is completed on the server', async () => {
  const { store, completed } = localStore({ recurringFrequency: 'daily' }, false);
  const f = fixture({ local: store });
  assert.deepEqual(await f.run(completeTarget, f.deps), { ok: true, message: 'Completed' });
  assert.equal(completed.length, 0);
  assert.equal(f.sent[0]!.body.occurrenceId, occurrenceId);
});

test('a failed save on the phone is reported and can be retried', async () => {
  const { store } = localStore({ recurringFrequency: null });
  const f = fixture({ local: { ...store, complete: async () => { throw new Error('database or disk is full'); } } });
  const outcome = await f.run(completeTarget, f.deps);
  assert.deepEqual(outcome && !outcome.ok && [outcome.title, outcome.retry], ['Not completed', true]);
  assert.equal(f.sent.length, 0);
});

test('Snooze names the notified time, and a retry hours later asks for the same new time', async () => {
  const f = fixture();
  const answer = f.setReply(async () => { throw new TypeError('Network request failed'); });
  assert.equal((await f.run(snoozeTarget, f.deps))?.ok, false);
  f.advance(2 * 3600_000); f.setReply(answer);
  assert.equal((await f.run(snoozeTarget, f.deps))?.ok, true);
  assert.deepEqual(f.sent[0]!.body, { occurrenceId, from: reminderAt, until: '2026-12-07T10:00:00.000Z' });
  assert.deepEqual(f.sent[1]!.body, f.sent[0]!.body);
  assert.equal(f.sent[0]!.path, `/api/tasks/${taskId}/reminder/snooze`);
  assert.equal(await f.run(snoozeTarget, f.deps), null);
  assert.equal(f.sent.length, 2);
});

test('an expired snooze time is dropped so the next tap picks a new one', async () => {
  const f = fixture();
  const answer = f.setReply(async () => Response.json({ code: 'SNOOZE_EXPIRED', error: 'That snooze time has passed.' }, { status: 409 }));
  assert.equal((await f.run(snoozeTarget, f.deps))?.ok, false);
  f.advance(3600_000); f.setReply(answer);
  assert.equal((await f.run(snoozeTarget, f.deps))?.ok, true);
  assert.equal(f.sent[1]!.body.until, '2026-12-07T11:00:00.000Z');
});

test('a moved reminder with no alert on this phone is not reported as snoozed', async () => {
  const f = fixture({ rescheduleLocal: async () => { throw new Error('offline'); } });
  const target: ReminderTarget = reminderTarget('snooze', { taskId, reminderAt, owner: 'user_1' })!;
  const outcome = await f.run(target, f.deps);
  assert.deepEqual(outcome && !outcome.ok && [outcome.title, outcome.retry], ['Alert not set', true]);
});
