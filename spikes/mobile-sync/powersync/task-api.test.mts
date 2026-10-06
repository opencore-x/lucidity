import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PowerSyncDatabase } from '../../../apps/mobile/node_modules/@powersync/node/lib/index.js';
import { uuidv7 } from '../../../apps/mobile/node_modules/uuidv7/dist/index.js';
import {
  ALICE,
  hasDb,
  setTestEnv,
  resetDatabase,
  as,
} from '../../../apps/api/src/test/harness.ts';
import { createRequire } from 'node:module';
const requireMobile = createRequire(
  new URL('../../../apps/mobile/package.json', import.meta.url),
);
const { setTokenGetter } = requireMobile('./lib/auth/requestSession.ts');
import { taskSyncSchema } from '../../../apps/mobile/lib/local-sync/task-schema.ts';
import { saveTaskAction } from '../../../apps/mobile/lib/local-sync/task-store.ts';
import { createTaskSyncSession } from '../../../apps/mobile/lib/local-sync/task-session.ts';
import {
  copyRecoveryToInbox,
  recoveryFromRow,
} from '../../../apps/mobile/lib/local-sync/task-recovery.ts';

test(
  'the real SQLite upload queue reaches the existing task API and survives a committed lost response',
  {
    skip: !hasDb && 'set TEST_DATABASE_URL',
  },
  async (t) => {
    setTestEnv();
    const { db } = await import('../../../apps/api/src/lib/db.ts');
    await resetDatabase(
      db as unknown as { execute: (query: string) => Promise<unknown> },
    );
    const app = (await import('../../../apps/api/src/app.ts')).createApp().app;
    const alice = as(app, ALICE);
    const directory = await mkdtemp(join(tmpdir(), 'lucidity-task-api-'));
    const local = new PowerSyncDatabase({
      schema: taskSyncSchema,
      database: { dbFilename: join(directory, 'tasks.sqlite') },
    });
    t.after(async () => {
      await local.close();
      await rm(directory, { recursive: true, force: true });
    });
    await local.init();
    const release = setTokenGetter(async () => ALICE.key);
    const session = createTaskSyncSession('https://api.test', ALICE.id);
    t.after(() => {
      session.close();
      release();
    });
    let loseResponse = true;
    t.mock.method(
      globalThis,
      'fetch',
      async (url: string | URL | Request, request?: RequestInit) => {
        const response = await app.request(String(url), request);
        if (loseResponse && response.ok) {
          loseResponse = false;
          throw new Error('response lost after commit');
        }
        return response;
      },
    );
    const created = await saveTaskAction(local, ALICE.id, {
      kind: 'create',
      data: {
        id: uuidv7(),
        title: 'Created offline',
        status: 'pending',
        priority: 500,
      },
    });
    await assert.rejects(
      session.connector.uploadData(local),
      /response lost after commit/,
    );
    assert.equal((await alice('GET', '/api/tasks')).body.tasks.length, 1);
    await saveTaskAction(local, ALICE.id, {
      kind: 'update',
      taskId: created.task.id,
      data: { title: 'Edited offline' },
    });
    await session.connector.uploadData(local);
    await session.connector.uploadData(local);
    assert.equal(
      (await alice('GET', `/api/tasks/${created.task.id}`)).body.title,
      'Edited offline',
    );
    const trash = await saveTaskAction(local, ALICE.id, {
      kind: 'trash',
      taskId: created.task.id,
    });
    await saveTaskAction(local, ALICE.id, {
      kind: 'restore',
      taskId: created.task.id,
      deletionBatchId: trash.operationId,
    });
    await session.connector.uploadData(local);
    await session.connector.uploadData(local);
    assert.equal(
      (await alice('GET', `/api/tasks/${created.task.id}`)).status,
      200,
    );
    assert.equal((await alice('GET', '/api/tasks')).body.tasks.length, 1);
    assert.equal(await local.getNextCrudTransaction(), null);
    assert.equal(
      Number(
        (await db.execute('SELECT count(*) FROM task_sync_receipts')).rows[0]
          ?.count,
      ),
      4,
    );
  },
);

test(
  'remote Trash wins over queued edits while their latest content remains recoverable',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  async (t) => {
    setTestEnv();
    const { db } = await import('../../../apps/api/src/lib/db.ts');
    await resetDatabase(
      db as unknown as { execute: (query: string) => Promise<unknown> },
    );
    const app = (await import('../../../apps/api/src/app.ts')).createApp().app;
    const alice = as(app, ALICE);
    const directory = await mkdtemp(join(tmpdir(), 'lucidity-trash-conflict-'));
    const open = async () => {
      const database = new PowerSyncDatabase({
        schema: taskSyncSchema,
        database: { dbFilename: join(directory, 'tasks.sqlite') },
      });
      await database.init();
      return database;
    };
    let local = await open();
    t.after(async () => {
      await local.close();
      await rm(directory, { recursive: true, force: true });
    });
    const release = setTokenGetter(async () => ALICE.key);
    const session = createTaskSyncSession('https://api.test', ALICE.id);
    t.after(() => {
      session.close();
      release();
    });
    t.mock.method(
      globalThis,
      'fetch',
      (url: string | URL | Request, request?: RequestInit) =>
        app.request(String(url), request),
    );
    const created = await saveTaskAction(local, ALICE.id, {
      kind: 'create',
      data: {
        id: uuidv7(),
        title: 'Original task',
        status: 'pending',
        priority: 500,
      },
    });
    await session.connector.uploadData(local);
    const firstEdit = await saveTaskAction(local, ALICE.id, {
      kind: 'update',
      taskId: created.task.id,
      data: { title: 'Offline title' },
    });
    await saveTaskAction(local, ALICE.id, {
      kind: 'update',
      taskId: created.task.id,
      data: { description: 'Later offline details' },
    });
    // Another client uses the normal API while this device still has live cached data.
    assert.equal(
      (await alice('DELETE', `/api/tasks/${created.task.id}`)).status,
      204,
    );
    const source = async () =>
      (
        await db.execute(
          `SELECT title, description, deleted_at, deletion_batch_id FROM tasks WHERE id = '${created.task.id}'`,
        )
      ).rows[0];
    const deleted = await source();
    assert.ok(deleted?.deleted_at);
    assert.ok(deleted?.deletion_batch_id);
    await session.connector.uploadData(local);
    await session.connector.uploadData(local);
    assert.equal(await local.getNextCrudTransaction(), null);
    assert.deepEqual(await source(), deleted);
    assert.equal(
      (await alice('GET', `/api/tasks/${created.task.id}`)).status,
      404,
    );
    assert.equal((await alice('GET', '/api/tasks')).body.tasks.length, 0);
    assert.equal(
      Number(
        (await db.execute('SELECT count(*) FROM task_sync_receipts')).rows[0]
          ?.count,
      ),
      1,
    );

    await local.close();
    local = await open();
    const recoveries = (
      await local.getAll<Record<string, unknown>>(
        'SELECT * FROM task_sync_recoveries',
      )
    ).map(recoveryFromRow);
    assert.equal(recoveries.length, 2);
    for (const recovery of recoveries) {
      assert.equal(recovery.status, 404);
      assert.equal(recovery.snapshot?.title, 'Offline title');
      assert.equal(recovery.snapshot?.description, 'Later offline details');
    }
    const copy = await copyRecoveryToInbox(
      local,
      ALICE.id,
      firstEdit.operationId,
    );
    assert.notEqual(copy.task.id, created.task.id);
    await session.connector.uploadData(local);
    const active = (await alice('GET', '/api/tasks')).body.tasks;
    assert.equal(active.length, 1);
    assert.equal(active[0].id, copy.task.id);
    assert.equal(active[0].title, 'Offline title');
    assert.equal(active[0].description, 'Later offline details');
    assert.equal(active[0].projectId, null);
    assert.deepEqual(await source(), deleted);
    assert.equal(await local.getNextCrudTransaction(), null);
    assert.equal(
      Number(
        (await db.execute('SELECT count(*) FROM task_sync_receipts')).rows[0]
          ?.count,
      ),
      2,
    );
  },
);
