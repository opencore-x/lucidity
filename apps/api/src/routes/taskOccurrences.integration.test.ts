import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

describe('fixed-schedule task occurrences', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, carol: ReturnType<typeof as>, projectId: string;
  const create = async (extra: Record<string, unknown> = {}) => {
    const result = await alice('POST', '/api/tasks', { title: 'Birthday fixture', projectId,
      dueDate: '2027-09-25T00:00:00Z', recurringFrequency: 'yearly', recurrenceTimeZone: 'Asia/Kolkata',
      recurringReminder: { daysBefore: 1, time: '22:00' }, ...extra });
    assert.equal(result.status, 201, JSON.stringify(result.body)); return result.body;
  };
  const history = async (id: string) => (await alice('GET', `/api/tasks/${id}/occurrences`)).body.occurrences;
  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js'); const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    const app = createApp().app; alice = as(app, ALICE); bob = as(app, BOB); carol = as(app, CAROL);
    projectId = (await alice('POST', '/api/projects', { name: 'Occurrence tests', key: 'RPT' })).body.id;
    await alice('POST', `/api/projects/${projectId}/members`, { identifier: '@bob', access: 'edit' });
  });
  test('early completion retains identity/history and advances past the selected year without resetting subtasks', async () => {
    const task = await create();
    const child = (await alice('POST', '/api/tasks', { title: 'Independent child', projectId, parentTaskId: task.id,
      dueDate: '2027-08-01T00:00:00Z', status: 'completed' })).body;
    const current = (await history(task.id)).find((o: any) => o.id === task.currentOccurrenceId);
    assert.equal(current.scheduledDate, '2027-09-25');
    assert.equal(current.reminderAt, '2027-09-24T16:30:00.000Z');
    const result = await bob('PATCH', `/api/tasks/${task.id}/occurrences/${current.id}`, { state: 'completed' });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.task.id, task.id); assert.equal(result.body.task.taskNumber, task.taskNumber);
    assert.equal(result.body.task.dueDate, '2028-09-25T00:00:00.000Z');
    const rows = await history(task.id);
    assert.equal(rows.find((o: any) => o.id === current.id).state, 'completed');
    assert.equal(rows.find((o: any) => o.id === result.body.task.currentOccurrenceId).reminderAt, '2028-09-24T16:30:00.000Z');
    const savedChild = (await alice('GET', `/api/tasks/${child.id}`)).body;
    assert.equal(savedChild.status, 'completed'); assert.equal(savedChild.dueDate, '2027-08-01T00:00:00.000Z');
    const events = (await alice('GET', `/api/tasks/${task.id}/activity`)).body.events;
    assert.equal(events[0].occurrenceId, current.id); assert.equal(events[0].actorId, BOB.id);
  });
  test('concurrent retries target one occurrence, and undo leaves later history intact', async () => {
    const task = await create();
    const path = `/api/tasks/${task.id}/occurrences/${task.currentOccurrenceId}`;
    const results = await Promise.all(Array.from({ length: 6 }, () => bob('PATCH', path, { state: 'completed' })));
    assert.ok(results.every((r) => r.status === 200));
    let rows = await history(task.id);
    assert.equal(rows.filter((o: any) => o.state === 'completed').length, 1);
    const next = results[0].body.task.currentOccurrenceId;
    assert.equal((await bob('PATCH', `/api/tasks/${task.id}/occurrences/${next}`, { state: 'completed' })).status, 200);
    assert.equal((await bob('PATCH', path, { state: 'pending' })).status, 200);
    rows = await history(task.id);
    assert.equal(rows.find((o: any) => o.id === next).state, 'completed');
    assert.equal(rows.find((o: any) => o.id === task.currentOccurrenceId).state, 'pending');
    const events = (await alice('GET', `/api/tasks/${task.id}/activity`)).body.events;
    assert.equal(events.filter((e: any) => e.type === 'occurrence').length, 3);
  });
  test('a server sweep advances unchecked birthdays while retaining the unfinished occurrence', async () => {
    const task = await create(); const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    await db.execute(sql`SELECT maintain_task_occurrences(${task.id}::uuid, '2027-09-26T00:00:00Z'::timestamptz)`);
    const next = (await alice('GET', `/api/tasks/${task.id}`)).body;
    assert.equal(next.dueDate, '2028-09-25T00:00:00.000Z');
    const rows = await history(task.id);
    assert.equal(rows.find((o: any) => o.id === task.currentOccurrenceId).state, 'pending');
    assert.equal(rows.find((o: any) => o.id === next.currentOccurrenceId).reminderAt, '2028-09-24T16:30:00.000Z');
  });
  test('maintenance sleeps until the next local calendar day', async () => {
    const { nextOccurrenceMaintenanceAt } = await import('../lib/taskOccurrences.js');
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    assert.equal(await nextOccurrenceMaintenanceAt(), null);
    const task = await create();
    await db.execute(sql`UPDATE tasks SET recurrence_time_zone = 'America/New_York' WHERE id = ${task.id}`);
    const now = Date.now();
    const next = await nextOccurrenceMaintenanceAt();
    assert.ok(next && next > now && next <= now + 25 * 3600_000);
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit' }).format(new Date(next));
    assert.equal(local, '00:00');
    await alice('DELETE', `/api/tasks/${task.id}`);
    assert.equal(await nextOccurrenceMaintenanceAt(), null);
  });
  test('month end, leap years and local DST reminder policies are explicit', async () => {
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    const result = await db.execute(sql`SELECT
      recurrence_date('2028-01-31', 'monthly', 1)::text AS feb,
      recurrence_date('2028-01-31', 'monthly', 2)::text AS march,
      recurrence_date('2028-02-29', 'yearly', 1)::text AS non_leap,
      recurrence_date('2028-02-29', 'yearly', 4)::text AS leap,
      occurrence_reminder('2027-03-14', '{"daysBefore":0,"time":"02:30"}', 'America/New_York') AT TIME ZONE 'UTC' AS gap,
      occurrence_reminder('2027-11-07', '{"daysBefore":0,"time":"01:30"}', 'America/New_York') AT TIME ZONE 'UTC' AS overlap`);
    assert.deepEqual(JSON.parse(JSON.stringify(result.rows[0])), { feb: '2028-02-29', march: '2028-03-31', non_leap: '2029-02-28', leap: '2032-02-29',
      gap: '2027-03-14 07:30:00', overlap: '2027-11-07 06:30:00' });
  });
  test('skip, edit one occurrence, edit future series and stop preserve history', async () => {
    const task = await create();
    const path = `/api/tasks/${task.id}/occurrences/${task.currentOccurrenceId}`;
    const moved = await alice('PATCH', path, { dueDate: '2027-09-26' });
    assert.equal(moved.status, 200); assert.equal(moved.body.occurrence.scheduledDate, '2027-09-25');
    assert.equal(moved.body.occurrence.reminderAt, '2027-09-25T16:30:00.000Z');
    await alice('PATCH', path, { state: 'skipped' });
    const edited = await alice('PATCH', `/api/tasks/${task.id}`, { dueDate: '2028-10-02T00:00:00Z' });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.recurrenceAnchor, '2028-10-02');
    assert.equal((await history(task.id)).find((o: any) => o.id === task.currentOccurrenceId).state, 'skipped');
    const stopped = await alice('PATCH', `/api/tasks/${task.id}`, { recurringFrequency: null });
    assert.equal(stopped.body.currentOccurrenceId, null);
    assert.equal(stopped.body.reminderAt, null);
    assert.equal(stopped.body.dueDatePrecision, 'date');
    assert.equal((await alice('PATCH', `/api/tasks/${task.id}/complete`, { occurrenceId: edited.body.currentOccurrenceId, state: 'completed' })).status, 409);
    assert.ok((await history(task.id)).every((o: any) => o.state !== 'pending'));
  });
  test('old clients cannot blindly advance a series, and absolute reminders are not inferred as rules', async () => {
    const task = await create({ recurringReminder: null, reminderAt: '2027-09-24T16:30:00Z' });
    assert.equal((await history(task.id)).find((o: any) => o.id === task.currentOccurrenceId).reminderAt, '2027-09-24T16:30:00.000Z');
    const edit = await alice('PATCH', `/api/tasks/${task.id}`, { reminderAt: '2027-09-24T17:30:00Z' });
    assert.equal(edit.body.reminderAt, '2027-09-24T17:30:00.000Z');
    assert.equal((await history(task.id)).find((o: any) => o.id === task.currentOccurrenceId).reminderAt, edit.body.reminderAt);
    assert.equal((await alice('PATCH', `/api/tasks/${task.id}/complete`)).status, 409);
    assert.equal((await alice('PATCH', `/api/tasks/${task.id}`, { status: 'completed' })).status, 409);
    const result = await alice('PATCH', `/api/tasks/${task.id}/complete`, { occurrenceId: task.currentOccurrenceId, state: 'completed' });
    assert.equal(result.status, 200); assert.equal(result.body.reminderAt, null);
    assert.ok((await history(task.id)).filter((o: any) => o.id !== task.currentOccurrenceId).every((o: any) => o.reminderAt === null));
    const undo = await alice('PATCH', `/api/tasks/${task.id}/complete`, { occurrenceId: task.currentOccurrenceId, state: 'pending' });
    assert.equal(undo.body.reminderAt, edit.body.reminderAt);
  });
  test('restoring pre-migration Trash initializes its schedule', async () => {
    const task = await create();
    await alice('DELETE', `/api/tasks/${task.id}`);
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    await db.execute(sql`DELETE FROM task_occurrences WHERE task_id = ${task.id}::uuid`);
    await db.execute(sql`WITH context AS MATERIALIZED (SELECT set_config('lucidity.task_lifecycle', 'restore', true))
      UPDATE tasks SET recurrence_anchor = NULL, recurrence_version = 0, current_occurrence_id = NULL FROM context WHERE id = ${task.id}::uuid`);
    const restored = await alice('POST', `/api/tasks/${task.id}/restore`);
    assert.equal(restored.status, 200, JSON.stringify(restored.body));
    assert.equal(restored.body.task.recurrenceAnchor, '2027-09-25');
    assert.ok(restored.body.task.currentOccurrenceId);
    assert.ok((await history(task.id)).length > 0);
  });
  test('ordinary desired-state retries retain the first completion time', async () => {
    const task = await create({ recurringFrequency: null, recurringReminder: null });
    const complete = () => alice('PATCH', `/api/tasks/${task.id}/complete`, { state: 'completed' });
    const first = await complete();
    assert.equal(first.status, 200);
    assert.ok(first.body.completedAt);
    assert.equal((await complete()).body.completedAt, first.body.completedAt);
  });
  test('occurrence history and edits obey shared access, identity and Trash boundaries', async () => {
    const task = await create(); const other = await create();
    const occurrencePath = `/api/tasks/${task.id}/occurrences/${task.currentOccurrenceId}`;
    const firstPage = await alice('GET', `/api/tasks/${task.id}/occurrences?limit=1`);
    assert.equal(firstPage.body.occurrences[0].id, task.currentOccurrenceId);
    assert.equal((await alice('GET', occurrencePath)).body.scheduledDate, '2027-09-25');
    assert.equal((await carol('GET', occurrencePath)).status, 403);
    assert.equal((await alice('GET', `/api/tasks/${task.id}/occurrences/${other.currentOccurrenceId}`)).status, 404);
    assert.equal((await carol('GET', `/api/tasks/${task.id}/occurrences`)).status, 403);
    await alice('POST', `/api/projects/${projectId}/members`, { identifier: '@carol', access: 'view' });
    assert.equal((await carol('GET', `/api/tasks/${task.id}/occurrences`)).status, 200);
    assert.equal((await carol('PATCH', `/api/tasks/${task.id}/occurrences/${task.currentOccurrenceId}`, { state: 'completed' })).status, 403);
    assert.equal((await bob('PATCH', `/api/tasks/${task.id}/occurrences/${other.currentOccurrenceId}`, { state: 'completed' })).status, 404);
    await alice('DELETE', `/api/tasks/${task.id}`);
    assert.equal((await alice('GET', occurrencePath)).status, 404);
    assert.equal((await alice('GET', `/api/tasks/${task.id}/occurrences`)).status, 404);
    assert.equal((await bob('PATCH', `/api/tasks/${task.id}/occurrences/${task.currentOccurrenceId}`, { state: 'completed' })).status, 404);
  });
});
