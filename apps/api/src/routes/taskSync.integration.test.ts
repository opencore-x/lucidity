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

  test('offline move chains keep UUIDs and old links while delayed acknowledgments cannot reallocate numbers', async () => {
    const { db } = await import('../lib/db.js');
    const projects = [];
    for (const key of ['AAA', 'BBB', 'CCC']) {
      projects.push((await alice('POST', '/api/projects', { name: key, key })).body);
    }
    const ids = [uuidv7(), uuidv7()];
    const accepted: TaskSyncCommand[] = [];
    const aliases: string[][] = [[], []];
    const oldLinks: { projectId: string; identifier: string; taskId: string }[] = [];
    const send = async (value: TaskSyncCommand) => {
      assert.equal((await upload(value)).status, 200);
      accepted.push(value);
    };
    const check = async (project: any | null, firstNumber: number | null) => {
      for (const [index, id] of ids.entries()) {
        const current = (await alice('GET', `/api/tasks/${id}`)).body;
        const number = firstNumber === null ? null : firstNumber + index;
        assert.equal(current.id, id);
        assert.equal(current.projectId, project?.id ?? null);
        assert.equal(current.taskNumber, number);
        assert.equal(current.parentTaskId, index === 0 ? null : ids[0]);
        assert.deepEqual(current.previousIdentifiers, aliases[index]);
        // The exact fields published to PowerSync must commit with the domain row.
        const projected = (await db.execute(`SELECT payload, audience FROM task_sync_tasks WHERE id = '${id}'`)).rows[0] as any;
        assert.equal(projected.payload.id, id);
        assert.equal(projected.payload.project_id, current.projectId);
        assert.equal(projected.payload.task_number, number);
        assert.deepEqual(projected.payload.previous_identifiers, aliases[index]);
        assert.deepEqual(projected.audience, [ALICE.id]);
        for (const link of oldLinks.filter((value) => value.taskId === id)) {
          const resolved = await alice('GET', `/api/tasks/by-identifier/${link.identifier}?project_id=${link.projectId}`);
          assert.equal(resolved.status, 200);
          assert.equal(resolved.body.task.id, id);
          assert.equal(resolved.body.identifier, project ? `${project.key}-${number}` : null);
        }
      }
    };
    const leave = (project: any, firstNumber: number) => {
      for (const [index, taskId] of ids.entries()) {
        const identifier = `${project.key}-${firstNumber + index}`;
        aliases[index]!.push(identifier);
        oldLinks.push({ projectId: project.id, identifier, taskId });
      }
    };
    for (const [index, id] of ids.entries()) {
      await send(command({ kind: 'create', data: {
        id, title: index === 0 ? 'Offline parent' : 'Offline child', projectId: projects[0].id,
        ...(index === 1 ? { parentTaskId: ids[0] } : {}), status: 'pending', priority: 500,
      } }));
    }
    await check(projects[0], 1);
    for (const index of [1, 2]) {
      leave(projects[index - 1], 1);
      await send(command({ kind: 'update', taskId: ids[0]!, data: { projectId: projects[index].id } }));
      await check(projects[index], 1);
    }
    leave(projects[2], 1);
    await send(command({ kind: 'update', taskId: ids[0]!, data: { projectId: null } }));
    await check(null, null);
    await send(command({ kind: 'update', taskId: ids[0]!, data: { projectId: projects[2].id } }));
    await check(projects[2], 3);

    // An earlier upload may have committed even though its response was lost.
    // Replaying every old command after later moves must not rewind the tree.
    const replays = await Promise.all([...accepted].reverse().map((value) => upload(value)));
    assert.ok(replays.every((response) => response.status === 200));
    await check(projects[2], 3);
    assert.equal(Number((await db.execute('SELECT count(*) FROM task_sync_receipts')).rows[0]?.count), accepted.length);
    for (const [index, project] of projects.entries()) {
      assert.equal((await alice('POST', '/api/tasks', { title: 'Next', projectId: project.id })).body.taskNumber, index === 2 ? 5 : 3);
    }
  });

  test('concurrent device uploads, REST creates and subtree moves share one destination number allocator', async () => {
    const { db } = await import('../lib/db.js');
    const destination = (await alice('POST', '/api/projects', { name: 'Shared destination', key: 'DST' })).body;
    assert.equal((await alice('POST', `/api/projects/${destination.id}/members`, { identifier: '@bob', access: 'edit' })).status, 201);
    const uploads: { value: TaskSyncCommand; user: TestUser }[] = [];
    const expectedIds: string[] = [];
    const oldLinks: { projectId: string; identifier: string; taskId: string; user: TestUser }[] = [];
    for (const [index, user] of [ALICE, BOB].entries()) {
      const client = as(app, user);
      const source = (await client('POST', '/api/projects', { name: `Source ${index}`, key: `SRC${index}` })).body;
      const root = (await client('POST', '/api/tasks', { title: 'Move parent', projectId: source.id })).body;
      const child = (await client('POST', '/api/tasks', { title: 'Move child', projectId: source.id, parentTaskId: root.id })).body;
      expectedIds.push(root.id, child.id);
      for (const task of [root, child]) oldLinks.push({ projectId: source.id, identifier: `${source.key}-${task.taskNumber}`, taskId: task.id, user });
      uploads.push({ value: command({ kind: 'update', taskId: root.id, data: { projectId: destination.id } }), user });
      for (let device = 0; device < 3; device++) {
        const id = uuidv7();
        expectedIds.push(id);
        uploads.push({ value: command({ kind: 'create', data: {
          id, title: `Device ${index}/${device}`, projectId: destination.id, status: 'pending', priority: 500,
        } }), user });
      }
    }
    const [responses, rest] = await Promise.all([
      Promise.all(uploads.flatMap(({ value, user }) => [upload(value, user), upload(value, user)])),
      Promise.all([alice, bob].map((client) => client('POST', '/api/tasks', { title: 'REST writer', projectId: destination.id }))),
    ]);
    assert.ok(responses.every((response) => response.status === 200), JSON.stringify(responses));
    assert.ok(rest.every((response) => response.status === 201), JSON.stringify(rest));
    expectedIds.push(...rest.map((response) => response.body.id));
    const rows = (await db.execute(`SELECT id, task_number FROM tasks WHERE project_id = '${destination.id}' ORDER BY task_number`)).rows;
    assert.deepEqual(rows.map((row) => row.task_number), Array.from({ length: 12 }, (_, index) => index + 1));
    assert.deepEqual(rows.map((row) => row.id).sort(), expectedIds.sort());
    for (const link of oldLinks) {
      const response = await as(app, link.user)('GET', `/api/tasks/by-identifier/${link.identifier}?project_id=${link.projectId}`);
      assert.equal(response.status, 200);
      assert.equal(response.body.task.id, link.taskId);
      assert.equal(response.body.identifier, `${destination.key}-${rows.find((row) => row.id === link.taskId)!.task_number}`);
    }
    assert.equal(Number((await db.execute(`SELECT count(*) FROM tasks t JOIN task_sync_tasks s ON s.id = t.id
      WHERE t.project_id = '${destination.id}' AND s.payload = task_sync_payload(t)
        AND s.audience = task_sync_audience(t)`)).rows[0]?.count), 12);
    assert.ok((await Promise.all(uploads.map(({ value, user }) => upload(value, user)))).every((response) => response.status === 200));
    assert.deepEqual((await db.execute(`SELECT id, task_number FROM tasks WHERE project_id = '${destination.id}' ORDER BY task_number`)).rows, rows);
    assert.equal(Number((await db.execute('SELECT count(*) FROM task_sync_receipts')).rows[0]?.count), uploads.length);
    assert.equal((await alice('POST', '/api/tasks', { title: 'After replays', projectId: destination.id })).body.taskNumber, 13);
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
