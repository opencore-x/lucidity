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
