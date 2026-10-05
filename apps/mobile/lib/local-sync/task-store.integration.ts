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
