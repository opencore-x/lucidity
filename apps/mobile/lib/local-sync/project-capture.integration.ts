import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PowerSyncDatabase } from '@powersync/node';
import { uuidv7 } from 'uuidv7';
import { literalProjectPlan } from '@lucidity/shared';
import {
  ProjectCaptureQueue,
  RetryProjectCapture,
  type ProjectCapture,
} from '../project-capture';
import { taskSyncSchema } from './task-schema';
import { saveLocalProjectCapture } from './project-capture';
import { saveCapturedProjectAction } from './task-context-store';
import { saveTaskAction } from './task-store';
import { taskConnector } from './task-connector';

const userId = '01900000-0000-7000-8000-0000000000a1';
const scope = { accountId: 'clerk-a', apiUrl: 'https://staging.example.test' };
const signal = () => new AbortController().signal;
const capture = (): ProjectCapture => ({
  id: uuidv7(),
  planId: uuidv7(),
  text: 'Offline project',
  organizationId: null,
  capturedAt: new Date().toISOString(),
  timeZone: 'UTC',
  state: 'queued',
  saveMode: 'local',
  plan: literalProjectPlan('Offline project', null),
});
async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-project-capture-'));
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
    runtime: () => ({ ...scope, database, userId, assertActive() {} }),
    async reopen() {
      await database.close();
      database = await open();
    },
  };
}

test('plain project is usable offline; restart after local commit before draft acknowledgment does not duplicate the upload', async (t) => {
  const f = await fixture(t);
  let disk: ProjectCapture[] = [],
    failAck = true;
  const queue = () =>
    new ProjectCaptureQueue({
      storage: {
        load: async () => structuredClone(disk),
        save: async (rows) => {
          if (failAck && rows.some((row) => row.state === 'done'))
            throw new Error('draft disk full');
          disk = structuredClone([...rows]);
        },
      },
      id: uuidv7,
      canSave: () => true,
      canPlan: () => false,
      context: async () => {
        throw new Error('No network expected');
      },
      plan: async () => {
        throw new Error('No planner expected');
      },
      create: async () => {
        throw new Error('No capture HTTP expected');
      },
      createLocal: (request, abort) =>
        saveLocalProjectCapture(request, abort, scope, f.runtime()),
      onCreated() {},
    });
  const first = queue();
  await assert.rejects(
    first.submit('Offline project', null, 'UTC'),
    /Could not save/,
  );
  const id = disk[0].id;
  assert.equal(disk[0].saveMode, 'local');
  assert.equal(
    (
      await f.database.get<{ name: string }>(
        'SELECT name FROM projects WHERE id = ?',
        [id],
      )
    ).name,
    'Offline project',
  );
  await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      projectId: id,
      title: 'Task inside offline project',
      status: 'pending',
      priority: 500,
    },
  });
  assert.equal((await f.database.getUploadQueueStats()).count, 2);
  first.dispose();
  await f.reopen();
  failAck = false;
  const restarted = queue();
  t.after(() => restarted.dispose());
  await restarted.flush();
  assert.equal(disk[0].state, 'done');
  assert.equal((await f.database.getUploadQueueStats()).count, 2);
  const rows = await f.database.getAll<{ metadata: string }>(
    "SELECT json_extract(data, '$.metadata') AS metadata FROM ps_crud ORDER BY id",
  );
  assert.equal(JSON.parse(rows[0].metadata).operationId, id);
  assert.equal(JSON.parse(rows[1].metadata).action.data.projectId, id);
  assert.equal(
    (await f.database.get<{ key: null }>('SELECT key FROM projects')).key,
    null,
  );
  assert.equal(
    (
      await f.database.get<{ task_number: null }>(
        'SELECT task_number FROM tasks',
      )
    ).task_number,
    null,
  );
});

test('old captures retain HTTP routing after upgrade and after a lost HTTP acknowledgment', async (t) => {
  const original = capture();
  delete original.saveMode;
  original.state = 'saving';
  let disk = [original],
    remoteCalls = 0,
    localCalls = 0;
  const queue = new ProjectCaptureQueue({
    storage: {
      load: async () => structuredClone(disk),
      save: async (rows) => {
        disk = structuredClone([...rows]);
      },
    },
    id: uuidv7,
    canSave: () => true,
    canPlan: () => false,
    context: async () => {
      throw new Error('No replanning');
    },
    plan: async () => {
      throw new Error('No replanning');
    },
    create: async (request) => {
      remoteCalls++;
      assert.equal(request.id, original.id);
      return { name: 'Original committed project' };
    },
    createLocal: async () => {
      localCalls++;
      throw new Error('Wrong route');
    },
    onCreated() {},
  });
  t.after(() => queue.dispose());
  await queue.flush();
  assert.equal(remoteCalls, 1);
  assert.equal(localCalls, 0);
  assert.equal(disk[0].state, 'done');
  const planned = await queue.submit(
    'Create a vacation project with packing tasks',
    null,
    'UTC',
  );
  assert.equal(planned.state, 'queued');
  assert.equal(planned.saveMode, undefined);
  assert.equal(planned.plan, undefined);
  assert.equal(localCalls, 0);
});

test('account, environment, cancellation and transaction guards prevent writing another scope', async (t) => {
  const f = await fixture(t),
    request = capture();
  for (const runtime of [
    undefined,
    { ...f.runtime(), accountId: 'clerk-b' },
    { ...f.runtime(), apiUrl: 'https://production.example.test' },
  ])
    await assert.rejects(
      saveLocalProjectCapture(request, signal(), scope, runtime),
      RetryProjectCapture,
    );
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    saveLocalProjectCapture(request, aborted.signal, scope, f.runtime()),
    RetryProjectCapture,
  );
  let checks = 0;
  await assert.rejects(
    saveLocalProjectCapture(request, signal(), scope, {
      ...f.runtime(),
      assertActive() {
        if (++checks === 3) throw new Error('Account closed during commit');
      },
    }),
    /Account closed/,
  );
  for (const table of ['projects', 'task_sync_project_captures', 'ps_crud'])
    assert.equal(
      (await f.database.getAll('SELECT id FROM ' + table)).length,
      0,
    );
});

test('rejected creation remains in recovery; replay of the draft handoff does not resurrect or resend it', async (t) => {
  const f = await fixture(t),
    request = capture();
  await saveLocalProjectCapture(request, signal(), scope, f.runtime());
  const sender = taskConnector({
    assertActive() {},
    signal: signal(),
    credentials: async () => null,
    fetch: async () =>
      Response.json({ error: 'Organization access revoked' }, { status: 403 }),
  });
  await sender.uploadData(f.database);
  assert.equal((await f.database.getUploadQueueStats()).count, 0);
  // Emulate the subsequent download checkpoint, as the recovery integration
  // tests do. Completing an upload alone does not apply a server checkpoint.
  await f.database.execute('DELETE FROM ps_data__projects WHERE id = ?', [
    request.id,
  ]);
  assert.equal((await f.database.getAll('SELECT id FROM projects')).length, 0);
  await f.reopen();
  await saveLocalProjectCapture(request, signal(), scope, f.runtime());
  assert.equal((await f.database.getUploadQueueStats()).count, 0);
  assert.equal((await f.database.getAll('SELECT id FROM projects')).length, 0);
  assert.equal(
    (await f.database.getAll('SELECT id FROM task_sync_recoveries')).length,
    1,
  );
  const changed = {
    ...request,
    text: 'Renamed',
    plan: literalProjectPlan('Renamed', null),
  };
  await assert.rejects(
    saveLocalProjectCapture(changed, signal(), scope, f.runtime()),
    /already saved/,
  );
});

test('real SQLITE_FULL rolls back the project, its handoff receipt and upload together', async (t) => {
  const f = await fixture(t);
  const { page_count: pages } = await f.database.get<{ page_count: number }>(
    'PRAGMA page_count',
  );
  const { page_size: size } = await f.database.get<{ page_size: number }>(
    'PRAGMA page_size',
  );
  const { max_page_count: limit } = await f.database.get<{
    max_page_count: number;
  }>('PRAGMA max_page_count');
  assert.ok(size * pages < 2 * 1024 * 1024);
  const action = {
    kind: 'create_project' as const,
    data: {
      id: uuidv7(),
      name: 'Retry',
      isArchived: false,
      aiReviewDepth: 'light' as const,
      description: 'x'.repeat(size * (pages + 1)),
    },
  };
  await f.database.execute(`PRAGMA max_page_count = ${pages}`);
  try {
    await assert.rejects(
      saveCapturedProjectAction(f.database, userId, action, () => {}),
      /database or disk is full|SQLITE_FULL/,
    );
    for (const table of ['projects', 'task_sync_project_captures', 'ps_crud'])
      assert.equal(
        (await f.database.getAll('SELECT id FROM ' + table)).length,
        0,
      );
  } finally {
    await f.database.execute(`PRAGMA max_page_count = ${limit}`);
  }
  await saveCapturedProjectAction(f.database, userId, action, () => {});
  await f.reopen();
  await saveCapturedProjectAction(f.database, userId, action, () => {});
  assert.equal((await f.database.getUploadQueueStats()).count, 1);
});
