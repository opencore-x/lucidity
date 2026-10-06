import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PowerSyncDatabase } from '@powersync/node';
import { uuidv7 } from 'uuidv7';
import { taskSyncSchema } from './task-schema';
import { saveTaskAction, taskFromRow } from './task-store';
import { taskConnector } from './task-connector';

const userId = '01900000-0000-7000-8000-0000000000a1';
async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-task-sync-'));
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
  return {
    get database() {
      return database;
    },
    async reopen() {
      await database.close();
      database = await open();
    },
  };
}
const create = (database: PowerSyncDatabase, title = 'Offline') =>
  saveTaskAction(database, userId, {
    kind: 'create',
    data: { id: uuidv7(), title, status: 'pending', priority: 500 },
  });
const connector = (
  fetch: (path: string, request: RequestInit) => Promise<Response>,
  assertActive = () => {},
) =>
  taskConnector({
    fetch,
    assertActive,
    credentials: async () => null,
    signal: new AbortController().signal,
  });

test('offline records and exact upload identity survive closing and reopening real SQLite', async (t) => {
  const f = await fixture(t);
  const saved = await create(f.database);
  assert.equal(saved.task.title, 'Offline');
  const pending = await f.database.getNextCrudTransaction();
  assert.ok(pending);
  assert.equal(
    JSON.parse(pending.crud[0].metadata!).operationId,
    saved.operationId,
  );
  await f.reopen();
  const row = await f.database.get<Record<string, unknown>>(
    'SELECT * FROM tasks WHERE id = ?',
    [saved.task.id],
  );
  assert.equal(taskFromRow(row).title, 'Offline');
  assert.equal(
    JSON.parse((await f.database.getNextCrudTransaction())!.crud[0].metadata!)
      .operationId,
    saved.operationId,
  );
});

test('upload retry sends the same ID and payload while preserving a newer local edit', async (t) => {
  const f = await fixture(t);
  const saved = await create(f.database);
  const requests: RequestInit[] = [];
  let lost = true;
  const sender = connector(async (_path, request) => {
    requests.push(request);
    if (lost) {
      lost = false;
      throw new Error('acknowledgment lost');
    }
    return Response.json({
      operationId: new Headers(request.headers).get('X-Lucidity-Operation-Id'),
      accepted: true,
    });
  });
  await assert.rejects(sender.uploadData(f.database), /acknowledgment lost/);
  await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: saved.task.id,
    data: { title: 'Newer', priority: 75 },
  });
  await sender.uploadData(f.database);
  assert.equal(requests[0].body, requests[1].body);
  assert.deepEqual(requests[0].headers, requests[1].headers);
  assert.equal(
    (
      await f.database.get<{ title: string }>(
        'SELECT title FROM tasks WHERE id = ?',
        [saved.task.id],
      )
    ).title,
    'Newer',
  );
  assert.ok(await f.database.getNextCrudTransaction());
  await sender.uploadData(f.database);
  assert.equal(await f.database.getNextCrudTransaction(), null);
});

test('temporary errors and unsupported versions retain the pending operation', async (t) => {
  const f = await fixture(t);
  await create(f.database);
  for (const status of [401, 408, 426, 429, 500, 503]) {
    await assert.rejects(
      connector(async () => new Response(null, { status })).uploadData(
        f.database,
      ),
    );
    assert.ok(await f.database.getNextCrudTransaction());
  }
  assert.equal(
    (await f.database.getAll('SELECT * FROM task_sync_recoveries')).length,
    0,
  );
});

test('permanent rejection archives the intent durably before advancing the queue', async (t) => {
  const f = await fixture(t);
  const rejected = await create(f.database, 'Recover me');
  const next = await create(f.database, 'Independent');
  await connector(async () =>
    Response.json({ error: 'Sharing was revoked' }, { status: 403 }),
  ).uploadData(f.database);
  await f.reopen();
  const recovery = await f.database.get<{ command: string; reason: string }>(
    'SELECT * FROM task_sync_recoveries',
  );
  assert.equal(JSON.parse(recovery.command).operationId, rejected.operationId);
  assert.equal(recovery.reason, 'Sharing was revoked');
  assert.equal(
    JSON.parse((await f.database.getNextCrudTransaction())!.crud[0].metadata!)
      .operationId,
    next.operationId,
  );
});

test('failed recovery persistence leaves the original operation queued', async (t) => {
  const f = await fixture(t);
  await create(f.database);
  t.mock.method(f.database, 'execute', async () => {
    throw new Error('disk full');
  });
  await assert.rejects(
    connector(async () => new Response(null, { status: 403 })).uploadData(
      f.database,
    ),
    /disk full/,
  );
  assert.ok(await f.database.getNextCrudTransaction());
});

test('an account switch during an upload cannot acknowledge or send further work', async (t) => {
  const f = await fixture(t);
  await create(f.database);
  let active = true;
  let requests = 0;
  const sender = connector(
    async (_path, request) => {
      requests++;
      active = false;
      return Response.json({
        operationId: new Headers(request.headers).get(
          'X-Lucidity-Operation-Id',
        ),
        accepted: true,
      });
    },
    () => {
      if (!active) throw new Error('account changed');
    },
  );
  await assert.rejects(sender.uploadData(f.database), /account changed/);
  assert.ok(await f.database.getNextCrudTransaction());
  await assert.rejects(sender.uploadData(f.database), /account changed/);
  assert.equal(requests, 1);
});

test('a mismatched acknowledgment never drops local work', async (t) => {
  const f = await fixture(t);
  await create(f.database);
  await assert.rejects(
    connector(async () =>
      Response.json({ operationId: uuidv7(), accepted: true }),
    ).uploadData(f.database),
    /another task upload/,
  );
  assert.ok(await f.database.getNextCrudTransaction());
});

test('an unknown queued protocol remains intact for a compatible app version', async (t) => {
  const f = await fixture(t);
  await f.database.execute(
    'INSERT INTO tasks(id, title, _metadata) VALUES (?, ?, ?)',
    [
      uuidv7(),
      'Future format',
      JSON.stringify({ version: 99, operationId: uuidv7(), action: {} }),
    ],
  );
  await assert.rejects(
    connector(async () => {
      assert.fail('must not send unknown commands');
    }).uploadData(f.database),
    /Update the app to synchronize/,
  );
  assert.ok(await f.database.getNextCrudTransaction());
});

test('local Trash and Undo retain identity and their captured command metadata', async (t) => {
  const f = await fixture(t);
  const created = await create(f.database);
  const trashed = await saveTaskAction(f.database, userId, {
    kind: 'trash',
    taskId: created.task.id,
  });
  assert.equal(trashed.task.deletionBatchId, trashed.operationId);
  await f.reopen();
  const restored = await saveTaskAction(f.database, userId, {
    kind: 'restore',
    taskId: created.task.id,
    deletionBatchId: trashed.operationId,
  });
  assert.equal(restored.task.deletedAt, null);
  assert.equal(restored.task.id, created.task.id);
  assert.equal((await f.database.getAll('SELECT * FROM tasks')).length, 1);
});

test('invalid local persistence rolls back the task together with its upload', async (t) => {
  const f = await fixture(t);
  // Simulate a write failure after the transaction has inserted the task but before its readback.
  const original = f.database.writeTransaction.bind(f.database);
  t.mock.method(
    f.database,
    'writeTransaction',
    (run: Parameters<typeof original>[0]) =>
      original(async (tx) => {
        await run(tx);
        throw new Error('commit failed');
      }),
  );
  await assert.rejects(create(f.database), /commit failed/);
  assert.equal((await f.database.getAll('SELECT * FROM tasks')).length, 0);
  assert.equal(await f.database.getNextCrudTransaction(), null);
});

test('SQLITE_FULL leaves no partial task or upload and a later retry persists once', async (t) => {
  const f = await fixture(t);
  const existing = await create(f.database, 'Previously saved');
  const before = await f.database.getAll('SELECT * FROM ps_crud ORDER BY id');
  const { page_size: pageSize } = await f.database.get<{ page_size: number }>(
    'PRAGMA page_size',
  );
  const { page_count: pageCount } = await f.database.get<{
    page_count: number;
  }>('PRAGMA page_count');
  const { max_page_count: originalLimit } = await f.database.get<{
    max_page_count: number;
  }>('PRAGMA max_page_count');
  // Cap this disposable database at its current size. No host disk is filled;
  // a description larger than the entire database forces a real SQLITE_FULL.
  assert.ok(pageSize * pageCount < 2 * 1024 * 1024);
  const description = 'x'.repeat(pageSize * (pageCount + 1));
  const action = {
    kind: 'create' as const,
    data: {
      id: uuidv7(),
      title: 'Retry after space is restored',
      description,
      status: 'pending' as const,
      priority: 500,
    },
  };
  await f.database.execute(`PRAGMA max_page_count = ${pageCount}`);
  try {
    await assert.rejects(
      saveTaskAction(f.database, userId, action),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /database or disk is full|SQLITE_FULL/);
        t.diagnostic(`SQLite capacity error: ${error.name}: ${error.message}`);
        return true;
      },
    );
    assert.equal(
      (
        await f.database.getAll('SELECT id FROM tasks WHERE id = ?', [
          action.data.id,
        ])
      ).length,
      0,
    );
    assert.deepEqual(
      await f.database.getAll('SELECT * FROM ps_crud ORDER BY id'),
      before,
    );
    assert.equal(
      (
        await f.database.get<{ title: string }>(
          'SELECT title FROM tasks WHERE id = ?',
          [existing.task.id],
        )
      ).title,
      'Previously saved',
    );
  } finally {
    await f.database.execute(`PRAGMA max_page_count = ${originalLimit}`);
  }
  const saved = await saveTaskAction(f.database, userId, action);
  await f.reopen();
  const rows = await f.database.getAll<{ id: string; description: string }>(
    'SELECT id, description FROM tasks WHERE id = ?',
    [action.data.id],
  );
  assert.deepEqual(rows, [{ id: action.data.id, description }]);
  const commands = await f.database.getAll<{ metadata: string }>(
    "SELECT json_extract(data, '$.metadata') AS metadata FROM ps_crud ORDER BY id",
  );
  assert.equal(commands.length, before.length + 1);
  assert.equal(
    commands.filter(
      (entry) => JSON.parse(entry.metadata).operationId === saved.operationId,
    ).length,
    1,
  );
});

async function localProject(database: PowerSyncDatabase, key: string) {
  const id = uuidv7();
  await database.execute(
    `INSERT INTO projects(id, user_id, name, key, is_archived, ai_review_depth, visibility, previous_keys, user_access, created_at, updated_at)
    VALUES (?, ?, ?, ?, 0, 'light', 'private', '[]', 'owner', ?, ?)`,
    [id, userId, key, key, new Date().toISOString(), new Date().toISOString()],
  );
  return id;
}

test('subtask creation, nested moves and due-date cascades commit one command per action', async (t) => {
  const f = await fixture(t);
  const source = await localProject(f.database, 'OLD'),
    destination = await localProject(f.database, 'NEW');
  const parent = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Parent',
      projectId: source,
      status: 'pending',
      priority: 500,
    },
  });
  const child = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Child',
      parentTaskId: parent.task.id,
      status: 'pending',
      priority: 500,
    },
  });
  const leaf = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Leaf',
      parentTaskId: child.task.id,
      status: 'pending',
      priority: 500,
    },
  });
  assert.equal(child.task.projectId, source);
  assert.equal(leaf.task.projectId, source);
  await f.database.execute('UPDATE tasks SET task_number = 9 WHERE id = ?', [
    child.task.id,
  ]);
  const changed = await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: parent.task.id,
    data: { projectId: destination, dueDate: new Date('2026-11-01T00:00:00Z') },
  });
  const rows = (
    await f.database.getAll<Record<string, unknown>>('SELECT * FROM tasks')
  ).map(taskFromRow);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.projectId, destination);
    assert.equal(row.dueDate?.toISOString(), '2026-11-01T00:00:00.000Z');
    assert.equal(row.taskNumber, null);
  }
  assert.equal(
    rows.find((row) => row.id === leaf.task.id)?.parentTaskId,
    child.task.id,
  );
  assert.deepEqual(
    rows.find((row) => row.id === child.task.id)?.previousIdentifiers,
    ['OLD-9'],
  );
  await f.reopen();
  const pending = await f.database.getAll<{ data: string }>(
    'SELECT data FROM ps_crud',
  );
  const changes = pending
    .map((row) => JSON.parse(row.data))
    .filter(
      (row) =>
        row.metadata &&
        JSON.parse(row.metadata).operationId === changed.operationId,
    );
  assert.ok(changes.length >= 3);
  assert.equal(new Set(changes.map((row) => row.metadata)).size, 1);
  await assert.rejects(
    saveTaskAction(f.database, userId, {
      kind: 'update',
      taskId: parent.task.id,
      data: { parentTaskId: leaf.task.id },
    }),
    /ancestor/,
  );
});

test('Trash and Undo preserve earlier deletions and reject child restore beneath a deleted parent', async (t) => {
  const f = await fixture(t);
  const parent = await create(f.database, 'Parent');
  const addChild = (title: string) =>
    saveTaskAction(f.database, userId, {
      kind: 'create',
      data: {
        id: uuidv7(),
        title,
        parentTaskId: parent.task.id,
        status: 'pending',
        priority: 500,
      },
    });
  const earlier = await addChild('Deleted separately');
  const later = await addChild('Deleted with parent');
  const first = await saveTaskAction(f.database, userId, {
    kind: 'trash',
    taskId: earlier.task.id,
  });
  const batch = await saveTaskAction(f.database, userId, {
    kind: 'trash',
    taskId: parent.task.id,
  });
  await assert.rejects(
    saveTaskAction(f.database, userId, {
      kind: 'restore',
      taskId: later.task.id,
      deletionBatchId: batch.operationId,
    }),
    /parent/,
  );
  await f.reopen();
  await saveTaskAction(f.database, userId, {
    kind: 'restore',
    taskId: parent.task.id,
    deletionBatchId: batch.operationId,
  });
  const rows = (
    await f.database.getAll<Record<string, unknown>>('SELECT * FROM tasks')
  ).map(taskFromRow);
  assert.equal(rows.find((row) => row.id === later.task.id)?.deletedAt, null);
  assert.equal(
    rows.find((row) => row.id === earlier.task.id)?.deletionBatchId,
    first.operationId,
  );
});

test('known view-only access rejects writes without changing rows or the SDK queue', async (t) => {
  const f = await fixture(t);
  const projectId = await localProject(f.database, 'VIEW');
  const task = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Shared',
      projectId,
      status: 'pending',
      priority: 500,
    },
  });
  await f.database.execute(
    'INSERT INTO project_access(id, user_access) VALUES (?, ?)',
    [projectId, 'view'],
  );
  const before = await f.database.getAll('SELECT * FROM ps_crud');
  await assert.rejects(
    saveTaskAction(f.database, userId, {
      kind: 'update',
      taskId: task.task.id,
      data: { title: 'Must not save' },
    }),
    /read-only/,
  );
  assert.deepEqual(await f.database.getAll('SELECT * FROM ps_crud'), before);
  assert.equal(
    (
      await f.database.get<{ title: string }>(
        'SELECT title FROM tasks WHERE id = ?',
        [task.task.id],
      )
    ).title,
    'Shared',
  );
});

test('changing an assignee or moving projects clears the old downloaded identity immediately', async (t) => {
  const f = await fixture(t);
  const source = await localProject(f.database, 'FROM'),
    destination = await localProject(f.database, 'TO');
  const created = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Assign',
      projectId: source,
      status: 'pending',
      priority: 500,
      assigneeId: userId,
    },
  });
  await f.database.execute('UPDATE tasks SET assignee = ? WHERE id = ?', [
    JSON.stringify({
      id: userId,
      name: 'Alice',
      handle: 'alice',
      avatarUrl: null,
    }),
    created.task.id,
  ]);
  const changed = await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: created.task.id,
    data: { assigneeId: uuidv7() },
  });
  assert.equal(changed.task.assignee, null);
  await f.database.execute('UPDATE tasks SET assignee = ? WHERE id = ?', [
    JSON.stringify({
      id: changed.task.assigneeId,
      name: 'Bob',
      handle: 'bob',
      avatarUrl: null,
    }),
    created.task.id,
  ]);
  const moved = await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: created.task.id,
    data: { projectId: destination },
  });
  assert.equal(moved.task.assigneeId, null);
  assert.equal(moved.task.assignee, null);
});
