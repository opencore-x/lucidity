import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

describe('private daily plans', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, carol: ReturnType<typeof as>;
  const date = '2026-09-27';
  const path = `/api/day-plans/${date}`;
  const newItem = (title = 'Call Nitin') => ({ kind: 'new', taskId: uuidv7(), title, focus: false });
  const link = (task: any) => ({ kind: 'task', taskId: task.id, occurrenceId: task.currentOccurrenceId ?? null, focus: true });
  const input = (items: unknown[], revision = 0) => ({ timeZone: 'Asia/Kolkata', mutationId: uuidv7(), revision, items });
  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    const app = createApp().app;
    alice = as(app, ALICE); bob = as(app, BOB); carol = as(app, CAROL);
  });
  test('saving links preserves team fields, creates undated Inbox tasks and keeps plans personal', async () => {
    const project = (await alice('POST', '/api/projects', { name: 'Lucidity', key: 'LUC' })).body;
    await alice('POST', `/api/projects/${project.id}/members`, { identifier: '@bob', access: 'edit' });
    const task = (await alice('POST', '/api/tasks', { title: 'Time blocking', projectId: project.id,
      dueDate: '2026-10-01T00:00:00Z', priority: 125 })).body;
    const before = await alice('GET', `/api/tasks/${task.id}`);
    assert.equal(before.status, 200);
    const fresh = newItem();
    const saved = await bob('PUT', path, input([link(task), fresh]));
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.items[0].task.title, 'Time blocking');
    assert.deepEqual((await alice('GET', `/api/tasks/${task.id}`)).body, before.body);
    const created = (await bob('GET', `/api/tasks/${fresh.taskId}`)).body;
    assert.equal(created.userId, BOB.id); assert.equal(created.projectId, null); assert.equal(created.dueDate, null);
    assert.equal((await alice('GET', path)).body.plan, null);
    assert.equal((await carol('GET', path)).body.plan, null);
    const events = (await bob('GET', `/api/tasks/${fresh.taskId}/activity`)).body.events;
    assert.equal(events[0].actorId, BOB.id);
  });
  test('simultaneous first saves and retries create exactly one set of tasks', async () => {
    const request = input([newItem()]);
    const results = await Promise.all(Array.from({ length: 5 }, () => alice('PUT', path, request)));
    assert.ok(results.every((result) => result.status === 200), JSON.stringify(results));
    assert.ok(results.every((result) => result.body.revision === 1));
    const tasks = await alice('GET', '/api/tasks?project_id=none');
    assert.equal(tasks.body.tasks.length, 1);
    const other = input([newItem('Review PR')]);
    assert.equal((await alice('PUT', path, other)).status, 409);
    assert.equal((await alice('GET', `/api/tasks/${(other.items[0] as any).taskId}`)).status, 404);
    assert.equal((await alice('PUT', path, { ...request, items: [] })).status, 409);
  });
  test('an id collision rolls back all newly created tasks and leaves the plan unchanged', async () => {
    const existing = (await alice('POST', '/api/tasks', { title: 'Already here' })).body;
    const first = newItem();
    const response = await alice('PUT', path, input([first, { ...newItem(), taskId: existing.id }]));
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.equal((await alice('GET', `/api/tasks/${first.taskId}`)).status, 404);
    assert.equal((await alice('GET', path)).body.plan, null);
    assert.equal((await alice('GET', `/api/tasks/${existing.id}`)).body.title, 'Already here');
  });
  test('foreign tasks and mismatched repeats cannot be introduced', async () => {
    const secret = (await bob('POST', '/api/tasks', { title: 'Private' })).body;
    assert.equal((await alice('PUT', path, input([link(secret)]))).status, 400);
    const repeating = (await alice('POST', '/api/tasks', { title: 'Birthday', dueDate: '2027-09-25', recurringFrequency: 'yearly' })).body;
    const another = (await alice('POST', '/api/tasks', { title: 'Another' })).body;
    assert.equal((await alice('PUT', path, input([{ ...link(repeating), occurrenceId: null }]))).status, 400);
    assert.equal((await alice('PUT', path, input([{ ...link(another), occurrenceId: repeating.currentOccurrenceId }]))).status, 400);
  });
  test('task deletion and revoked membership redact linked titles on subsequent reads', async () => {
    const project = (await alice('POST', '/api/projects', { name: 'Private project', key: 'PRV' })).body;
    await alice('POST', `/api/projects/${project.id}/members`, { identifier: '@bob', access: 'view' });
    const task = (await alice('POST', '/api/tasks', { title: 'Confidential', projectId: project.id })).body;
    assert.equal((await bob('PUT', path, input([link(task)]))).status, 200);
    assert.equal((await bob('GET', path)).body.plan.items[0].task.canComplete, false);
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    await db.execute(sql`DELETE FROM project_members WHERE user_id = ${BOB.id} AND project_id = ${project.id}`);
    assert.equal((await bob('GET', path)).body.plan.items[0].task, null);
    assert.equal((await bob('PUT', path, input([link(task)], 1))).status, 200);
    assert.equal((await alice('PUT', path, input([link(task)]))).status, 200);
    await alice('DELETE', `/api/tasks/${task.id}`);
    assert.equal((await alice('GET', path)).body.plan.items[0].task, null);
  });
  test('plans retain the completed occurrence when the series advances, and expose previous plans', async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Birthday', dueDate: '2027-09-25', recurringFrequency: 'yearly' })).body;
    await alice('PUT', path, input([link(task)]));
    const completed = await alice('PATCH', `/api/tasks/${task.id}/occurrences/${task.currentOccurrenceId}`, { state: 'completed' });
    assert.equal(completed.status, 200);
    const previous = (await alice('GET', '/api/day-plans/2026-09-28')).body.previous;
    assert.equal(previous.items[0].task.completed, true);
    assert.equal(previous.items[0].occurrenceId, task.currentOccurrenceId);
    assert.notEqual(previous.items[0].occurrenceId, completed.body.task.currentOccurrenceId);
    assert.equal(previous.date, date);
  });
  test('bad dates and blank titles are rejected without creating a plan', async () => {
    assert.equal((await alice('GET', '/api/day-plans/2026-02-30')).status, 400);
    assert.equal((await alice('PUT', path, input([{ ...newItem(), title: '   ' }]))).status, 400);
    assert.equal((await alice('GET', path)).body.plan, null);
  });
});
