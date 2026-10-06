import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PowerSyncDatabase } from '@powersync/node';
import { uuidv7 } from 'uuidv7';
import { taskSyncSchema } from './task-schema';
import { saveTaskAction } from './task-store';
import { taskConnector } from './task-connector';
import {
  copyRecoveryToInbox,
  discardRecovery,
  exportRecovery,
  recoveryFromRow,
  retryRecovery,
} from './task-recovery';

const userId = '01900000-0000-7000-8000-0000000000a1';
async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-recovery-'));
  const open = async () => {
    const db = new PowerSyncDatabase({
      schema: taskSyncSchema,
      database: { dbFilename: join(directory, 'tasks.sqlite') },
    });
    await db.init();
    return db;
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
const sender = (status = 200, capture?: (request: RequestInit) => void) =>
  taskConnector({
    assertActive() {},
    signal: new AbortController().signal,
    credentials: async () => null,
    fetch: async (_path, request) => {
      capture?.(request);
      return status === 200
        ? Response.json({
            operationId: new Headers(request.headers).get(
              'X-Lucidity-Operation-Id',
            ),
            accepted: true,
          })
        : Response.json({ error: 'Sharing was revoked' }, { status });
    },
  });
const create = (db: PowerSyncDatabase) =>
  saveTaskAction(db, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Original',
      description: 'Saved on device',
      status: 'pending',
      priority: 500,
    },
  });

test('recovery export and copying retain saved content after revocation removes the shared row', async (t) => {
  const f = await fixture(t);
  const saved = await create(f.database);
  await sender(403).uploadData(f.database);
  await f.reopen();
  const recovery = recoveryFromRow(
    await f.database.get('SELECT * FROM task_sync_recoveries'),
  );
  assert.match(exportRecovery(recovery), /Saved on device/);
  assert.equal(recovery.retryOperationId, null);
  // Only a sync checkpoint edits the internal table in production. Emulate revoked access here.
  await f.database.execute('DELETE FROM ps_data__tasks WHERE id = ?', [
    saved.task.id,
  ]);
  const copy = await copyRecoveryToInbox(f.database, userId, recovery.id);
  assert.notEqual(copy.task.id, saved.task.id);
  assert.equal(copy.task.title, 'Original');
  assert.equal(copy.task.description, 'Saved on device');
  assert.equal(copy.task.projectId, null);
  await discardRecovery(f.database, recovery.id);
  assert.equal(
    (await f.database.getAll('SELECT * FROM task_sync_recoveries')).length,
    0,
  );
  assert.ok(await f.database.getNextCrudTransaction());
});

test('retry cannot reorder an older rejection ahead of newer edits or roll back their projection', async (t) => {
  const f = await fixture(t);
  const saved = await create(f.database);
  await sender().uploadData(f.database);
  const old = await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: saved.task.id,
    data: { title: 'Rejected edit' },
  });
  await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: saved.task.id,
    data: { title: 'Newest edit', priority: 17 },
  });
  await sender(403).uploadData(f.database);
  await assert.rejects(
    retryRecovery(f.database, userId, old.operationId),
    /Newer edits/,
  );
  const copy = await copyRecoveryToInbox(f.database, userId, old.operationId);
  assert.equal(copy.task.title, 'Newest edit');
  assert.equal(copy.task.priority, 17);
  const current = await f.database.get<{ title: string; priority: number }>(
    'SELECT title, priority FROM tasks WHERE id = ?',
    [saved.task.id],
  );
  assert.deepEqual(current, { title: 'Newest edit', priority: 17 });
});

test('a rejected create and its later edits remain recoverable after restart and canonical removal', async (t) => {
  const f = await fixture(t);
  const saved = await create(f.database);
  const edited = await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: saved.task.id,
    data: {
      title: 'Edited before reconnecting',
      description: 'Newest offline details',
      priority: 23,
    },
  });
  await sender(403).uploadData(f.database);
  await assert.rejects(
    retryRecovery(f.database, userId, saved.operationId),
    /Newer edits/,
  );
  const pending = await f.database.getNextCrudTransaction();
  assert.equal(
    JSON.parse(pending!.crud[0].metadata!).operationId,
    edited.operationId,
  );
  await sender(404).uploadData(f.database);
  assert.equal(await f.database.getNextCrudTransaction(), null);
  // A downloaded checkpoint has no server row for a permanently rejected create.
  await f.database.execute('DELETE FROM ps_data__tasks WHERE id = ?', [
    saved.task.id,
  ]);
  await f.reopen();
  const recoveries = (
    await f.database.getAll<Record<string, unknown>>(
      'SELECT * FROM task_sync_recoveries ORDER BY created_at, id',
    )
  ).map(recoveryFromRow);
  assert.equal(recoveries.length, 2);
  for (const recovery of recoveries) {
    assert.equal(recovery.snapshot?.title, 'Edited before reconnecting');
    assert.match(exportRecovery(recovery), /Newest offline details/);
  }
  const copied = await copyRecoveryToInbox(
    f.database,
    userId,
    saved.operationId,
  );
  assert.notEqual(copied.task.id, saved.task.id);
  assert.equal(copied.task.title, 'Edited before reconnecting');
  assert.equal(copied.task.description, 'Newest offline details');
  assert.equal(copied.task.priority, 23);
  assert.equal(copied.task.projectId, null);
  assert.equal(
    (await f.database.getAll('SELECT * FROM task_sync_recoveries')).length,
    2,
  );
});

test('retry uses a fresh operation ID, stays visible while pending and clears only after a matching acknowledgment', async (t) => {
  const f = await fixture(t);
  const saved = await create(f.database);
  await sender(403).uploadData(f.database);
  const retried = await retryRecovery(f.database, userId, saved.operationId);
  assert.notEqual(retried.operationId, saved.operationId);
  await f.reopen();
  const archived = recoveryFromRow(
    await f.database.get('SELECT * FROM task_sync_recoveries'),
  );
  assert.equal(archived.retryOperationId, retried.operationId);
  await assert.rejects(
    discardRecovery(f.database, saved.operationId),
    /retry waiting/,
  );
  let request: RequestInit | undefined;
  await sender(200, (sent) => {
    request = sent;
  }).uploadData(f.database);
  assert.equal(
    new Headers(request!.headers).get('X-Lucidity-Operation-Id'),
    retried.operationId,
  );
  assert.equal(JSON.parse(request!.body as string).id, saved.task.id);
  assert.equal(
    (await f.database.getAll('SELECT * FROM task_sync_recoveries')).length,
    0,
  );
  assert.equal(await f.database.getNextCrudTransaction(), null);
});

test('a failed retry updates the same recovery without duplicating or losing its saved snapshot', async (t) => {
  const f = await fixture(t);
  const saved = await create(f.database);
  await sender(403).uploadData(f.database);
  const retry = await retryRecovery(f.database, userId, saved.operationId);
  await sender(409).uploadData(f.database);
  const rows = (
    await f.database.getAll<Record<string, unknown>>(
      'SELECT * FROM task_sync_recoveries',
    )
  ).map(recoveryFromRow);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, saved.operationId);
  assert.equal(rows[0].command.operationId, retry.operationId);
  assert.equal(rows[0].retryOperationId, null);
  assert.equal(rows[0].snapshot?.description, 'Saved on device');
});

test('replaying a rejected retry after stopping between archive and queue completion keeps one recovery', async (t) => {
  const f = await fixture(t);
  const saved = await create(f.database);
  await sender(403).uploadData(f.database);
  const retry = await retryRecovery(f.database, userId, saved.operationId);
  const pending = await f.database.getNextCrudTransaction();
  assert.ok(pending);
  const stopped = t.mock.method(
    f.database,
    'getNextCrudTransaction',
    async () => ({
      ...pending,
      complete: async () => {
        throw new Error('Stopped after durable archive');
      },
    }),
  );
  await assert.rejects(
    sender(409).uploadData(f.database),
    /Stopped after durable archive/,
  );
  stopped.mock.restore();
  await f.reopen();
  assert.ok(await f.database.getNextCrudTransaction());
  await sender(409).uploadData(f.database);
  const recoveries = (
    await f.database.getAll<Record<string, unknown>>(
      'SELECT * FROM task_sync_recoveries',
    )
  ).map(recoveryFromRow);
  assert.equal(recoveries.length, 1);
  assert.equal(recoveries[0].id, saved.operationId);
  assert.equal(recoveries[0].command.operationId, retry.operationId);
  assert.equal(recoveries[0].retryOperationId, null);
  assert.equal(recoveries[0].snapshot?.description, 'Saved on device');
  assert.equal(await f.database.getNextCrudTransaction(), null);
});

test('retrying Trash gives Undo the fresh deletion batch while retaining earlier child deletions', async (t) => {
  const f = await fixture(t);
  const parent = await create(f.database);
  const child = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Earlier deletion',
      parentTaskId: parent.task.id,
      status: 'pending',
      priority: 500,
    },
  });
  const sibling = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Same batch',
      parentTaskId: parent.task.id,
      status: 'pending',
      priority: 500,
    },
  });
  while (await f.database.getNextCrudTransaction())
    await sender().uploadData(f.database);
  const earlier = await saveTaskAction(f.database, userId, {
    kind: 'trash',
    taskId: child.task.id,
  });
  await sender().uploadData(f.database);
  const rejected = await saveTaskAction(f.database, userId, {
    kind: 'trash',
    taskId: parent.task.id,
  });
  await sender(403).uploadData(f.database);
  const retry = await retryRecovery(f.database, userId, rejected.operationId);
  const batch = await f.database.get<{ deletion_batch_id: string }>(
    'SELECT deletion_batch_id FROM tasks WHERE id = ?',
    [parent.task.id],
  );
  assert.equal(batch.deletion_batch_id, retry.operationId);
  assert.equal(
    (
      await f.database.get<{ deletion_batch_id: string }>(
        'SELECT deletion_batch_id FROM tasks WHERE id = ?',
        [sibling.task.id],
      )
    ).deletion_batch_id,
    retry.operationId,
  );
  assert.equal(
    (
      await f.database.get<{ deletion_batch_id: string }>(
        'SELECT deletion_batch_id FROM tasks WHERE id = ?',
        [child.task.id],
      )
    ).deletion_batch_id,
    earlier.operationId,
  );
  await f.reopen();
  const undo = await saveTaskAction(f.database, userId, {
    kind: 'restore',
    taskId: parent.task.id,
    deletionBatchId: retry.operationId,
  });
  assert.equal(undo.task.deletedAt, null);
  const bodies: RequestInit[] = [];
  while (await f.database.getNextCrudTransaction())
    await sender(200, (request) => bodies.push(request)).uploadData(f.database);
  assert.equal(
    new Headers(bodies[0].headers).get('X-Lucidity-Operation-Id'),
    retry.operationId,
  );
  assert.equal(
    JSON.parse(bodies[1].body as string).deletionBatchId,
    retry.operationId,
  );
});
