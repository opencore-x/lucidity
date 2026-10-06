import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PowerSyncDatabase } from '@powersync/node';
import { taskIdentifier, type Project, type TaskSyncCommand } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { projectColumns, taskColumns, taskSyncSchema } from './task-schema';
import { saveProjectAction, saveTaskAction } from './task-store';
import { taskConnector } from './task-connector';
import { columnsFor, projectFromRow, taskFromRow } from './task-rows';
import { projectQuery, taskQuery } from './task-queries';

const userId = '01900000-0000-7000-8000-0000000000a1';

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-task-numbering-'));
  const open = async () => {
    const database = new PowerSyncDatabase({
      schema: taskSyncSchema,
      database: { dbFilename: join(directory, 'tasks.sqlite') },
    });
    await database.init();
    return database;
  };
  let database = await open();
  t.after(async () => {
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });
  const requests: {
    path: string;
    body: Record<string, unknown>;
    operationId: string;
  }[] = [];
  const sender = taskConnector({
    credentials: async () => null,
    assertActive() {},
    signal: new AbortController().signal,
    async fetch(path, request) {
      const operationId = new Headers(request.headers).get(
        'X-Lucidity-Operation-Id',
      )!;
      requests.push({
        path,
        body: JSON.parse(String(request.body)),
        operationId,
      });
      return Response.json({ operationId, accepted: true });
    },
  });
  return {
    get database() {
      return database;
    },
    requests,
    async reopen() {
      await database.close();
      database = await open();
    },
    async uploadOne() {
      await sender.uploadData(database);
    },
    async drain() {
      while (await database.getNextCrudTransaction())
        await sender.uploadData(database);
    },
    async task(id: string) {
      const query = taskQuery(id);
      return taskFromRow(await database.get(query.sql, query.parameters));
    },
    async project(name: string) {
      return (
        await saveProjectAction(database, userId, {
          kind: 'create_project',
          data: {
            id: uuidv7(),
            name,
            isArchived: false,
            aiReviewDepth: 'light',
          },
        })
      ).project;
    },
    async create(projectId: string | null, parentTaskId?: string) {
      return (
        await saveTaskAction(database, userId, {
          kind: 'create',
          data: {
            id: uuidv7(),
            title: 'Offline task',
            projectId,
            parentTaskId,
            status: 'pending',
            priority: 500,
          },
        })
      ).task;
    },
  };
}

test('offline project creates and move chains retain UUIDs and leave display numbers to the server', async (t) => {
  const f = await fixture(t);
  const source = await f.project('Source'),
    destination = await f.project('Destination');
  const task = await f.create(source.id);
  const inbox = await f.create(null);
  for (const projectId of [destination.id, null, source.id, destination.id]) {
    const moved = await saveTaskAction(f.database, userId, {
      kind: 'update',
      taskId: task.id,
      data: { projectId },
    });
    assert.equal(moved.task.id, task.id);
    assert.equal(moved.task.projectId, projectId);
    assert.equal(moved.task.taskNumber, null);
    assert.deepEqual(
      moved.task.previousIdentifiers,
      [],
      'An unassigned number must not become a historical alias',
    );
  }
  await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: inbox.id,
    data: { projectId: destination.id },
  });
  await f.reopen();
  for (const id of [task.id, inbox.id]) {
    const saved = await f.task(id);
    assert.equal(saved.projectId, destination.id);
    assert.equal(saved.taskNumber, null);
  }

  // An upload acknowledgment alone does not contain a canonical project number.
  while (await f.database.getNextCrudTransaction()) {
    await f.uploadOne();
    assert.equal((await f.task(task.id)).projectId, destination.id);
    assert.equal((await f.task(task.id)).taskNumber, null);
  }
  assert.deepEqual(
    f.requests.slice(0, 4).map((request) => request.body.id),
    [source.id, destination.id, task.id, inbox.id],
  );
  assert.deepEqual(
    f.requests.slice(4, 8).map((request) => request.body.projectId),
    [destination.id, null, source.id, destination.id],
  );
  assert.ok(
    f.requests
      .slice(4)
      .every(
        (request) =>
          request.path === `/api/tasks/${task.id}` ||
          request.path === `/api/tasks/${inbox.id}`,
      ),
  );
  assert.ok(
    f.requests.every(
      (request) =>
        !('taskNumber' in request.body) &&
        !('previousIdentifiers' in request.body),
    ),
  );

  // Apply authoritative replicated values after all pending commands have been acknowledged.
  await f.database.execute(
    "UPDATE ps_data__projects SET data = json_set(data, '$.key', 'DEST') WHERE id = ?",
    [destination.id],
  );
  for (const [index, id] of [task.id, inbox.id].entries()) {
    await f.database.execute(
      "UPDATE ps_data__tasks SET data = json_set(data, '$.task_number', ?) WHERE id = ?",
      [71 + index, id],
    );
  }
  await f.reopen();
  const project = projectQuery(destination.id);
  const downloadedProject = projectFromRow(
    await f.database.get(project.sql, project.parameters),
  );
  assert.equal(
    taskIdentifier(downloadedProject.key, (await f.task(task.id)).taskNumber),
    'DEST-71',
  );
  assert.equal(
    taskIdentifier(downloadedProject.key, (await f.task(inbox.id)).taskNumber),
    'DEST-72',
  );
  assert.equal(
    await f.database.getNextCrudTransaction(),
    null,
    'Receiving numbers must not create another upload',
  );
});

test('moving a numbered tree clears every old number immediately and does not resurrect it on a move back', async (t) => {
  const f = await fixture(t);
  const source = await f.project('Source'),
    destination = await f.project('Destination');
  const parent = await f.create(source.id);
  const child = await f.create(source.id, parent.id);
  const leaf = await f.create(source.id, child.id);
  const ids = [parent.id, child.id, leaf.id];
  await f.drain();
  await f.database.execute(
    "UPDATE ps_data__projects SET data = json_set(data, '$.key', 'SOURCE') WHERE id = ?",
    [source.id],
  );
  for (const [index, id] of ids.entries()) {
    await f.database.execute(
      "UPDATE ps_data__tasks SET data = json_set(data, '$.task_number', ?) WHERE id = ?",
      [11 + index, id],
    );
  }
  const move = await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: parent.id,
    data: { projectId: destination.id },
  });
  const pending = (await f.database.getNextCrudTransaction())!;
  assert.deepEqual(
    new Set(pending.crud.map((change) => change.id)),
    new Set(ids),
  );
  for (const change of pending.crud) {
    const command: TaskSyncCommand = JSON.parse(change.metadata!);
    assert.equal(
      command.operationId,
      move.operationId,
      'The server must allocate the whole move once',
    );
  }
  await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: parent.id,
    data: { projectId: source.id },
  });
  await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: leaf.id,
    data: { title: 'Newest leaf edit' },
  });
  await f.reopen();
  await f.uploadOne();
  for (const [index, id] of ids.entries()) {
    const saved = await f.task(id);
    assert.equal(saved.id, id);
    assert.equal(
      saved.projectId,
      source.id,
      'Acknowledging the older move must preserve the newer destination',
    );
    assert.equal(
      saved.taskNumber,
      null,
      'Returning to the old project needs a fresh server number',
    );
    assert.deepEqual(saved.previousIdentifiers, [`SOURCE-${11 + index}`]);
  }
  assert.equal((await f.task(child.id)).parentTaskId, parent.id);
  assert.equal((await f.task(leaf.id)).parentTaskId, child.id);
  assert.equal((await f.task(leaf.id)).title, 'Newest leaf edit');
  const uploadedMoves = f.requests.filter(
    (request) => request.path === `/api/tasks/${parent.id}`,
  );
  assert.equal(
    uploadedMoves.length,
    1,
    'One subtree action must not upload once per changed descendant',
  );
  await f.drain();
  assert.equal(
    (await f.task(leaf.id)).taskNumber,
    null,
    'The accepted move still waits for its authoritative download',
  );
});

test('the real sync checkpoint barrier keeps intermediate project numbers behind pending moves across restart', async (t) => {
  const f = await fixture(t);
  const projects: Project[] = [];
  for (const name of ['A', 'B', 'C']) projects.push(await f.project(name));
  await f.drain();
  const created = await f.create(projects[0].id);
  const intermediate = (
    await saveTaskAction(f.database, userId, {
      kind: 'update',
      taskId: created.id,
      data: { projectId: projects[1].id },
    })
  ).task;
  const final = (
    await saveTaskAction(f.database, userId, {
      kind: 'update',
      taskId: created.id,
      data: { projectId: projects[2].id },
    })
  ).task;
  await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: created.id,
    data: { title: 'Newest offline title' },
  });

  // Feed deterministic server protocol lines through the actual SQLite sync engine.
  // Writing backing tables directly would bypass the checkpoint barrier being tested.
  async function control(command: string, payload: unknown = null) {
    const value =
      typeof payload === 'string'
        ? payload
        : payload === null
          ? null
          : JSON.stringify(payload);
    return f.database.writeTransaction(async (tx) => {
      const { result } = await tx.get<{ result: string }>(
        'SELECT CAST(powersync_control(?, ?) AS TEXT) AS result',
        [command, value],
      );
      return result;
    });
  }
  async function start() {
    await control('start', {
      parameters: {},
      active_streams: [],
      include_defaults: true,
      checkpoint_mode: 'legacy',
    });
    await control('connection', 'established');
  }
  let op = 0;
  function put(table: string, id: string, data: Record<string, unknown>) {
    return {
      op: 'PUT',
      op_id: String(++op),
      object_type: table,
      object_id: id,
      checksum: 1,
      subkey: '',
      data: JSON.stringify(data),
    };
  }
  async function checkpoint() {
    await control('line_text', {
      checkpoint: {
        last_op_id: String(op),
        write_checkpoint: String(op),
        buckets: [{ bucket: 'numbering', checksum: op, count: op }],
      },
    });
  }
  async function download(entries: ReturnType<typeof put>[]) {
    await checkpoint();
    await control('line_text', {
      data: {
        bucket: 'numbering',
        data: entries,
        has_more: false,
        after: String(op - entries.length),
        next_after: String(op),
      },
    });
    return control('line_text', {
      checkpoint_complete: { last_op_id: String(op) },
    });
  }
  async function assertPendingDestination() {
    const local = await f.task(created.id);
    assert.equal(local.id, created.id);
    assert.equal(local.projectId, projects[2].id);
    assert.equal(local.title, 'Newest offline title');
    assert.equal(local.taskNumber, null);
  }
  await start();
  try {
    await download([
      ...projects.map((project, index) =>
        put(
          'projects',
          project.id,
          Object.fromEntries(
            columnsFor(
              { ...project, key: ['AA', 'BB', 'CC'][index] },
              projectColumns,
            ),
          ),
        ),
      ),
      put(
        'tasks',
        created.id,
        Object.fromEntries(
          columnsFor({ ...created, taskNumber: 17 }, taskColumns),
        ),
      ),
    ]);
    await assertPendingDestination();
    await f.uploadOne();
    await control('completed_upload');
    await assertPendingDestination();
    await f.uploadOne();
    await download([
      put(
        'tasks',
        created.id,
        Object.fromEntries(
          columnsFor({ ...intermediate, taskNumber: 21 }, taskColumns),
        ),
      ),
    ]);
    await assertPendingDestination();

    await control('stop');
    await f.reopen();
    await start();
    await checkpoint();
    await control('line_text', {
      checkpoint_complete: { last_op_id: String(op) },
    });
    await assertPendingDestination();
    await f.uploadOne();
    await download([
      put(
        'tasks',
        created.id,
        Object.fromEntries(
          columnsFor({ ...final, taskNumber: 23 }, taskColumns),
        ),
      ),
    ]);
    await assertPendingDestination();
    await f.uploadOne();
    assert.equal(await f.database.getNextCrudTransaction(), null);
    await control('completed_upload');
    await assertPendingDestination();

    // The SDK requests this checkpoint after the connector has drained the queue.
    await control('target_checkpoint_request_id', String(op + 1));
    await control('completed_upload');
    await assertPendingDestination();
    const applied = await download([
      put(
        'tasks',
        created.id,
        Object.fromEntries(
          columnsFor(
            {
              ...final,
              title: 'Newest offline title',
              taskNumber: 23,
              previousIdentifiers: ['AA-17', 'BB-21'],
            },
            taskColumns,
          ),
        ),
      ),
    ]);
    assert.match(
      applied,
      /DidCompleteSync/,
      'The final checked stream must actually apply',
    );
    const canonical = await f.task(created.id);
    assert.equal(canonical.id, created.id);
    assert.equal(canonical.projectId, projects[2].id);
    assert.equal(canonical.title, 'Newest offline title');
    assert.equal(canonical.taskNumber, 23);
    assert.deepEqual(canonical.previousIdentifiers, ['AA-17', 'BB-21']);
    const query = projectQuery(canonical.projectId!);
    const project = projectFromRow(await f.database.get(query.sql, query.parameters));
    assert.equal(taskIdentifier(project.key, canonical.taskNumber), 'CC-23');
    assert.equal(await f.database.getNextCrudTransaction(), null);
  } finally {
    await control('stop');
  }
});
