import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { Hono } from 'hono';
import { TaskEventSchema, type TaskEvent } from '@lucidity/shared';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

describe('task activity', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: Hono;
  let alice: ReturnType<typeof as>;
  let bob: ReturnType<typeof as>;
  let carol: ReturnType<typeof as>;
  let taskId: string;
  let projectId: string;
  const history = async (id = taskId): Promise<TaskEvent[]> => {
    const response = await alice('GET', `/api/tasks/${id}/activity`);
    assert.equal(response.status, 200);
    return response.body.events.map((event: unknown) => TaskEventSchema.parse(event));
  };

  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    app = createApp().app;
    alice = as(app, ALICE);
    bob = as(app, BOB);
    carol = as(app, CAROL);
    projectId = (await alice('POST', '/api/projects', { name: 'Activity project' })).body.id;
    assert.equal((await alice('POST', `/api/projects/${projectId}/members`, {
      identifier: '@bob', access: 'edit',
    })).status, 201);
    const created = await alice('POST', '/api/tasks', {
      title: 'Original title', projectId, description: 'Original description',
    });
    assert.equal(created.status, 201);
    taskId = created.body.id;
  });

  test('records the actual member and groups meaningful fields from one save', async () => {
    const response = await bob('PATCH', `/api/tasks/${taskId}`, {
      title: 'Changed title', description: 'Changed description',
      dueDate: '2027-09-25T00:00:00.000Z', reminderAt: '2027-09-24T16:30:00.000Z',
    });
    assert.equal(response.status, 200);
    const events = await history();
    assert.equal(events.length, 2);
    assert.equal(events[1]!.type, 'created');
    assert.equal(events[1]!.actorId, ALICE.id);
    const changed = events[0]!;
    assert.equal(changed.actorId, BOB.id);
    assert.equal(changed.actorHandle, 'bob');
    assert.equal(changed.actorKind, 'human');
    assert.equal(changed.changes.length, 4);
    assert.deepEqual(changed.changes.find((change) => change.field === 'title'), {
      field: 'title', from: 'Original title', to: 'Changed title',
    });
    assert.equal(new Date(changed.changes.find((change) => change.field === 'reminderAt')!.to as string).toISOString(),
      '2027-09-24T16:30:00.000Z');
  });

  test('no-op saves, ordering and review stamps do not create noise', async () => {
    assert.equal((await alice('PATCH', `/api/tasks/${taskId}`, { title: 'Original title' })).status, 200);
    assert.equal((await alice('PATCH', '/api/tasks/reorder', { taskIds: [taskId] })).status, 200);
    assert.equal((await alice('PATCH', `/api/tasks/${taskId}/review`)).status, 200);
    assert.equal((await history()).length, 1);
    assert.equal((await alice('PATCH', `/api/tasks/${taskId}/complete`)).status, 200);
    assert.deepEqual((await history())[0]!.changes, [{ field: 'status', from: 'pending', to: 'completed' }]);
  });

  test('history uses task permissions and has no edit or delete API', async () => {
    assert.equal((await carol('GET', `/api/tasks/${taskId}/activity`)).status, 403);
    assert.equal((await alice('POST', `/api/projects/${projectId}/members`, {
      identifier: '@carol', access: 'view',
    })).status, 201);
    assert.equal((await carol('GET', `/api/tasks/${taskId}/activity`)).status, 200);
    assert.equal((await carol('PATCH', `/api/tasks/${taskId}`, { title: 'Forbidden' })).status, 403);
    const [created] = await history();
    assert.equal((await alice('PATCH', `/api/tasks/${taskId}/activity/${created!.id}`, { type: 'updated' })).status, 404);
    assert.equal((await alice('DELETE', `/api/tasks/${taskId}/activity/${created!.id}`)).status, 404);
    assert.equal((await history()).length, 1);
  });

  test('agent claims keep the authenticated member and do not leak into later requests', async () => {
    const response = await app.request(`/api/tasks/${taskId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${BOB.key}`, 'Content-Type': 'application/json',
        'X-Lucidity-Actor': 'agent', 'X-Lucidity-Agent-Provider': 'codex',
        'X-Lucidity-Agent-Model': 'Example model', 'X-Lucidity-Agent-Client': 'Conductor',
      },
      body: JSON.stringify({ title: 'Agent change', actorId: ALICE.id }),
    });
    assert.equal(response.status, 200);
    const [agent] = await history();
    assert.equal(agent!.actorId, BOB.id);
    assert.equal(agent!.actorKind, 'agent');
    assert.equal(agent!.agentProvider, 'codex');
    assert.equal(agent!.agentModel, 'Example model');
    assert.equal(agent!.agentClient, 'Conductor');
    await alice('PATCH', `/api/tasks/${taskId}`, { title: 'Human change' });
    const [human] = await history();
    assert.equal(human!.actorId, ALICE.id);
    assert.equal(human!.actorKind, 'human');
    assert.equal(human!.agentProvider, null);
  });

  test('concurrent edits retain an unbroken before/after chain', async () => {
    const responses = await Promise.all([
      alice('PATCH', `/api/tasks/${taskId}`, { title: 'Alice change' }),
      bob('PATCH', `/api/tasks/${taskId}`, { title: 'Bob change' }),
    ]);
    assert.ok(responses.every((response) => response.status === 200));
    const events = (await history()).filter((event) => event.type === 'updated').reverse();
    assert.equal(events.length, 2);
    assert.equal(events[0]!.changes[0]!.from, 'Original title');
    assert.equal(events[1]!.changes[0]!.from, events[0]!.changes[0]!.to);
    assert.equal((await alice('GET', `/api/tasks/${taskId}`)).body.title, events[1]!.changes[0]!.to);
  });

  test('an audit failure rolls back its task mutation', async () => {
    const { withTaskActor } = await import('../lib/taskActivity.js');
    const { tasks, eq } = await import('@lucidity/db');
    await assert.rejects(withTaskActor({ userId: '01900000-0000-7000-8000-000000000099', kind: 'human' },
      (database) => database.update(tasks).set({ title: 'Must roll back' }).where(eq(tasks.id, taskId))));
    assert.equal((await alice('GET', `/api/tasks/${taskId}`)).body.title, 'Original title');
    assert.equal((await history()).length, 1);
  });

  test('cursor pagination has no missing or duplicate events', async () => {
    for (const priority of [100, 200, 300]) await bob('PATCH', `/api/tasks/${taskId}`, { priority });
    const expected = (await history()).map((event) => event.id);
    const found: string[] = [];
    let cursor: string | null = null;
    do {
      const response = await alice('GET', `/api/tasks/${taskId}/activity?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      assert.equal(response.status, 200);
      found.push(...response.body.events.map((event: TaskEvent) => event.id));
      cursor = response.body.nextCursor;
    } while (cursor);
    assert.deepEqual(found, expected);
    assert.equal((await alice('GET', `/api/tasks/${taskId}/activity?cursor=invalid`)).status, 400);
    assert.equal((await alice('GET', `/api/tasks/${taskId}/activity?limit=500`)).status, 400);
  });

  test('propagated dates retain the member who changed the parent', async () => {
    const child = (await alice('POST', '/api/tasks', { title: 'Child', projectId, parentTaskId: taskId })).body;
    await bob('PATCH', `/api/tasks/${taskId}`, { dueDate: '2027-09-25T00:00:00Z' });
    const [event] = await history(child.id);
    assert.equal(event!.actorId, BOB.id);
    assert.equal(event!.changes[0]!.field, 'dueDate');
  });
});
