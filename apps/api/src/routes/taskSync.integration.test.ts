import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { taskSyncRequest, type TaskSyncCommand, type TaskSyncAction } from '@lucidity/shared';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL, type TestUser } from '../test/harness.js';

describe('durable task uploads', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: ReturnType<typeof import('../app.js').createApp>['app'];
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>;
  const command = (action: TaskSyncAction): TaskSyncCommand => ({ version: 1, operationId: uuidv7(), action });
  const upload = async (value: TaskSyncCommand, user: TestUser = ALICE, version = '1') => {
    const { path, ...request } = taskSyncRequest(value);
    const response = await app.request(path, { ...request, headers: {
      ...request.headers, 'X-Lucidity-Sync-Version': version,
      Authorization: `Bearer ${user.key}`, 'Content-Type': 'application/json',
    } });
    return { status: response.status, body: await response.json() as any };
  };
  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    app = createApp().app;
    alice = as(app, ALICE); bob = as(app, BOB);
  });

  test('lost create acknowledgment and concurrent redelivery allocate one task and one number', async () => {
    const projectId = (await alice('POST', '/api/projects', { name: 'Offline', key: 'OFF' })).body.id;
    const id = uuidv7();
    const value = command({ kind: 'create', data: { id, title: 'Flight task', projectId, status: 'pending', priority: 500 } });
    const responses = await Promise.all([upload(value), upload(value), upload(value)]);
    for (const response of responses) {
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, { operationId: value.operationId, accepted: true });
    }
    const rows = (await alice('GET', '/api/tasks')).body.tasks;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, id);
    assert.equal(rows[0].taskNumber, 1);
    assert.equal((await alice('POST', '/api/tasks', { title: 'Next', projectId })).body.taskNumber, 2);
  });

  test('a delayed replay cannot overwrite a newer edit and independent fields survive', async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Initial' })).body;
    const old = command({ kind: 'update', taskId: task.id, data: { title: 'Offline' } });
    assert.equal((await upload(old)).status, 200);
    await alice('PATCH', `/api/tasks/${task.id}`, { title: 'Newer', priority: 100 });
    assert.equal((await upload(old)).status, 200);
    const independent = command({ kind: 'update', taskId: task.id, data: { description: 'Still keep this' } });
    assert.equal((await upload(independent)).status, 200);
    const current = (await alice('GET', `/api/tasks/${task.id}`)).body;
    assert.equal(current.title, 'Newer'); assert.equal(current.priority, 100);
    assert.equal(current.description, 'Still keep this');
    assert.equal((await upload({ ...old, action: { ...old.action, kind: 'update', taskId: task.id, data: { title: 'ID reused' } } })).status, 409);
  });

  test('descendant due dates retain UTC values on a non-UTC API host', async () => {
    const previousTimeZone = process.env.TZ;
    process.env.TZ = 'Asia/Kolkata';
    try {
      const parent = (await alice('POST', '/api/tasks', { title: 'Parent' })).body;
      const child = (await alice('POST', '/api/tasks', { title: 'Child', parentTaskId: parent.id })).body;
      const grandchild = (await alice('POST', '/api/tasks', { title: 'Grandchild', parentTaskId: child.id })).body;
      const dueDate = new Date('2026-12-01T00:00:00.000Z');
      assert.equal((await upload(command({ kind: 'update', taskId: parent.id, data: { dueDate } }))).status, 200);
      for (const task of [parent, child, grandchild]) {
        assert.equal((await alice('GET', `/api/tasks/${task.id}`)).body.dueDate, dueDate.toISOString());
      }
      assert.equal((await upload(command({ kind: 'update', taskId: parent.id, data: { dueDate: null } }))).status, 200);
      for (const task of [parent, child, grandchild]) {
        assert.equal((await alice('GET', `/api/tasks/${task.id}`)).body.dueDate, null);
      }
    } finally {
      if (previousTimeZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimeZone;
    }
  });

  test('replays acknowledge without disclosing content after sharing is revoked', async () => {
    const projectId = (await alice('POST', '/api/projects', { name: 'Shared', key: 'SHR' })).body.id;
    await alice('POST', `/api/projects/${projectId}/members`, { identifier: '@bob', access: 'edit' });
    const task = (await alice('POST', '/api/tasks', { title: 'Private later', projectId })).body;
    const value = command({ kind: 'update', taskId: task.id, data: { title: 'Bob edit' } });
    assert.equal((await upload(value, BOB)).status, 200);
    assert.equal((await alice('DELETE', `/api/projects/${projectId}/members/${BOB.id}`)).status, 204);
    assert.deepEqual((await upload(value, BOB)).body, { operationId: value.operationId, accepted: true });
    assert.equal((await upload(value, CAROL)).status, 403);
    assert.equal((await upload(command({ kind: 'update', taskId: task.id, data: { title: 'New denied edit' } }), BOB)).status, 403);
  });

  test('rejected uploads leave no receipt and do not reserve a task number', async () => {
    const projectId = (await alice('POST', '/api/projects', { name: 'Only Alice', key: 'ALC' })).body.id;
    const value = command({ kind: 'create', data: { id: uuidv7(), title: 'Denied', projectId, status: 'pending', priority: 500 } });
    assert.equal((await upload(value, BOB)).status, 403);
    const { db } = await import('../lib/db.js');
    assert.equal(Number((await db.execute('SELECT count(*) FROM task_sync_receipts')).rows[0]?.count), 0);
    await alice('POST', `/api/projects/${projectId}/members`, { identifier: '@bob', access: 'edit' });
    assert.equal((await upload(value, BOB)).status, 200);
    assert.equal((await bob('GET', `/api/tasks/${value.action.kind === 'create' && value.action.data.id}`)).body.taskNumber, 1);
  });

  test('receipt failure rolls back the task, its number allocation and its audit history', async () => {
    const { db } = await import('../lib/db.js');
    const projectId = (await alice('POST', '/api/projects', { name: 'Rollback', key: 'RBK' })).body.id;
    // A deferred trigger fails at commit, after the handler has returned success.
    await db.execute(`CREATE FUNCTION fail_sync_test_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'simulated receipt commit failure'; END $$;
      CREATE CONSTRAINT TRIGGER fail_sync_test AFTER INSERT ON task_sync_receipts
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fail_sync_test_commit()`);
    try {
      const value = command({ kind: 'create', data: { id: uuidv7(), title: 'Rollback', projectId, status: 'pending', priority: 500 } });
      assert.equal((await upload(value)).status, 500);
      assert.equal((await alice('GET', '/api/tasks')).body.tasks.length, 0);
      assert.equal(Number((await db.execute('SELECT count(*) FROM task_events')).rows[0]?.count), 0);
      assert.equal(Number((await db.execute('SELECT count(*) FROM task_sync_receipts')).rows[0]?.count), 0);
    } finally {
      await db.execute('DROP TRIGGER fail_sync_test ON task_sync_receipts; DROP FUNCTION fail_sync_test_commit()');
    }
    assert.equal((await alice('POST', '/api/tasks', { title: 'Next', projectId })).body.taskNumber, 1);
  });

  test('Trash retry and captured-batch Undo preserve task identity and newer deletions', async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Parent' })).body;
    const child = (await alice('POST', '/api/tasks', { title: 'Child', parentTaskId: task.id })).body;
    const trash = command({ kind: 'trash', taskId: task.id });
    assert.equal((await upload(trash)).status, 200);
    assert.equal((await upload(trash)).status, 200);
    const undo = command({ kind: 'restore', taskId: task.id, deletionBatchId: trash.operationId });
    assert.equal((await upload(undo)).status, 200);
    assert.equal((await alice('GET', `/api/tasks/${child.id}`)).status, 200);
    const secondTrash = command({ kind: 'trash', taskId: task.id });
    await upload(secondTrash);
    assert.equal((await upload(undo)).status, 200);
    assert.equal((await alice('GET', `/api/tasks/${task.id}`)).status, 404);
    assert.equal((await upload({ ...undo, operationId: uuidv7() })).status, 409);
  });

  test('captured occurrence completion does not advance twice after a lost acknowledgment', async () => {
    const task = (await alice('POST', '/api/tasks', {
      title: 'Repeat', dueDate: '2030-01-01T00:00:00Z', recurringFrequency: 'daily', recurrenceAnchor: '2030-01-01', recurrenceTimeZone: 'UTC',
    })).body;
    assert.ok(task.currentOccurrenceId);
    const value = command({ kind: 'complete', taskId: task.id, occurrenceId: task.currentOccurrenceId, state: 'completed' });
    assert.equal((await upload(value)).status, 200);
    const advanced = (await alice('GET', `/api/tasks/${task.id}`)).body;
    assert.notEqual(advanced.currentOccurrenceId, task.currentOccurrenceId);
    assert.equal((await upload(value)).status, 200);
    assert.equal((await alice('GET', `/api/tasks/${task.id}`)).body.currentOccurrenceId, advanced.currentOccurrenceId);
  });

  test('offline project, milestone, parent and child IDs survive retries and preserve ordering', async () => {
    const projectId = uuidv7(), milestoneId = uuidv7(), parentId = uuidv7(), childId = uuidv7();
    const changes: TaskSyncCommand[] = [
      command({ kind: 'create_project', data: { id: projectId, name: 'Queued project', isArchived: false, aiReviewDepth: 'light' } }),
      command({ kind: 'create_milestone', data: { id: milestoneId, projectId, name: 'Queued milestone' } }),
      command({ kind: 'create', data: { id: parentId, projectId, milestoneId, title: 'Parent', status: 'pending', priority: 500 } }),
      command({ kind: 'create', data: { id: childId, projectId, parentTaskId: parentId, title: 'Child', status: 'pending', priority: 500 } }),
    ];
    for (const change of changes) {
      assert.equal((await upload(change)).status, 200);
      assert.equal((await upload(change)).status, 200);
    }
    assert.equal((await alice('GET', `/api/tasks/${childId}`)).body.parentTaskId, parentId);
    assert.equal((await alice('GET', `/api/tasks/${parentId}`)).body.milestoneId, milestoneId);
    assert.equal((await alice('GET', '/api/projects')).body.length, 1);
    const reorder = command({ kind: 'reorder', taskIds: [childId, parentId] });
    assert.equal((await upload(reorder)).status, 200);
    assert.equal((await upload(reorder)).status, 200);
    assert.equal((await upload(command({ kind: 'reorder', taskIds: [childId, parentId] }), BOB)).status, 403);
  });

  test('provisional offline occurrence UUID resolves only its captured series identity', async () => {
    const task = (await alice('POST', '/api/tasks', {
      title: 'Offline repeat', dueDate: '2030-01-01T00:00:00Z', recurringFrequency: 'daily', recurrenceAnchor: '2030-01-01', recurrenceTimeZone: 'UTC',
    })).body;
    const identity = { version: 1, ordinal: 0 };
    const value = command({ kind: 'complete', taskId: task.id, occurrenceId: uuidv7(), occurrenceIdentity: identity, state: 'completed' });
    assert.equal((await upload(value)).status, 200);
    assert.equal((await upload(value)).status, 200);
    const history = (await alice('GET', `/api/tasks/${task.id}/occurrences`)).body.occurrences;
    assert.equal(history.find((row: any) => row.ordinal === 0).state, 'completed');
    const mismatched = command({ kind: 'complete', taskId: task.id, occurrenceId: task.currentOccurrenceId, occurrenceIdentity: { version: 1, ordinal: 1 }, state: 'pending' });
    assert.equal((await upload(mismatched)).status, 409);
    const unknown = command({ kind: 'complete', taskId: task.id, occurrenceId: uuidv7(), occurrenceIdentity: { version: 999, ordinal: 0 }, state: 'completed' });
    assert.equal((await upload(unknown)).status, 404);
  });

  test('late offline recurrence completion fills a missed historical identity from the server rule', async () => {
    const task = (await alice('POST', '/api/tasks', {
      title: 'Long offline', dueDate: '2020-01-01', recurringFrequency: 'daily', recurrenceAnchor: '2020-01-01', recurrenceTimeZone: 'UTC',
    })).body;
    const value = command({ kind: 'complete', taskId: task.id, occurrenceId: uuidv7(), occurrenceIdentity: { version: 1, ordinal: 1 }, state: 'completed' });
    assert.equal((await upload(value)).status, 200);
    assert.equal((await upload(value)).status, 200);
    const { db } = await import('../lib/db.js');
    const row = (await db.execute(`SELECT state, due_date::text AS due FROM task_occurrences WHERE task_id='${task.id}' AND version=1 AND ordinal=1`)).rows[0];
    assert.deepEqual(row, { state: 'completed', due: '2020-01-02' });
  });

  test('unsupported versions and implicit toggles are rejected before mutating', async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Unchanged' })).body;
    const value = command({ kind: 'complete', taskId: task.id, state: 'completed' });
    assert.equal((await upload(value, ALICE, '2')).status, 426);
    const response = await app.request(`/api/tasks/${task.id}/complete`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${ALICE.key}`, 'Content-Type': 'application/json',
        'X-Lucidity-Sync-Version': '1', 'X-Lucidity-Operation-Id': uuidv7() }, body: '{}',
    });
    assert.equal(response.status, 400);
    assert.equal((await alice('GET', `/api/tasks/${task.id}`)).body.status, 'pending');
  });
});
