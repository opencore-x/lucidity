import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { PowerSyncDatabase } from '@powersync/node';
import { QueryClient, QueryObserver, type QueryObserverResult } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import type { TaskSyncCommand } from '@lucidity/shared';
import { taskSyncSchema } from './task-schema';
import { saveTaskAction } from './task-store';
import { taskConnector } from './task-connector';
import { archiveTaskRejection, recoveryFromRow, recoveryQuery, retryRecovery } from './task-recovery';
import { watchTaskQueries } from './task-query-watch';

const userId = '01900000-0000-7000-8000-0000000000a1';
async function observed<T>(observer: { getCurrentResult(): QueryObserverResult<T> }, predicate: (data: T) => boolean): Promise<T> {
  for (let i = 0; i < 300; i++) {
    const result = observer.getCurrentResult();
    if (result.isError) throw result.error;
    if (result.data !== undefined && predicate(result.data)) return result.data;
    await delay(10);
  }
  assert.fail(`Mounted query did not refresh: ${JSON.stringify(observer.getCurrentResult().data)}`);
}

test('mounted task and recovery queries follow SQLite writes, downloads and accepted retries until account disposal', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-query-watch-'));
  const database = new PowerSyncDatabase({ schema: taskSyncSchema, database: { dbFilename: join(directory, 'tasks.sqlite') } });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'always' } } });
  t.after(async () => { cache.clear(); await database.close(); await rm(directory, { recursive: true, force: true }); });
  await database.init();
  const saved = await saveTaskAction(database, userId, {
    kind: 'create', data: { id: uuidv7(), title: 'Before download', status: 'pending', priority: 500 },
  });
  await (await database.getNextCrudTransaction())!.complete();
  let taskReads = 0;
  const tasks = new QueryObserver(cache, {
    queryKey: ['tasks', { project: null }],
    queryFn: () => {
      taskReads++;
      return database.getAll<{ title: string }>('SELECT title FROM tasks WHERE deleted_at IS NULL');
    },
  });
  const recoveries = new QueryObserver(cache, {
    queryKey: ['task-sync-recoveries'],
    queryFn: async () => {
      const query = recoveryQuery();
      return (await database.getAll<Record<string, unknown>>(query.sql, query.parameters)).map(recoveryFromRow);
    },
  });
  t.after(tasks.subscribe(() => {}));
  t.after(recoveries.subscribe(() => {}));
  let changes = 0;
  const dispose = watchTaskQueries(database, cache, () => { changes++; });
  t.after(dispose);
  await observed(tasks, rows => rows[0]?.title === 'Before download');
  await observed(recoveries, rows => rows.length === 0);

  // Apply a replicated-table change without a task mutation or explicit cache invalidation.
  await database.execute(`UPDATE ps_data__tasks SET data = json_set(data, '$.title', ?) WHERE id = ?`, ['Downloaded edit', saved.task.id]);
  await observed(tasks, rows => rows[0]?.title === 'Downloaded edit');
  assert.equal(await database.getNextCrudTransaction(), null, 'Download must not manufacture a local upload');

  const trashed = await saveTaskAction(database, userId, { kind: 'trash', taskId: saved.task.id });
  await observed(tasks, rows => rows.length === 0);
  await (await database.getNextCrudTransaction())!.complete();
  await saveTaskAction(database, userId, { kind: 'restore', taskId: saved.task.id, deletionBatchId: trashed.operationId });
  await observed(tasks, rows => rows[0]?.title === 'Downloaded edit');
  await (await database.getNextCrudTransaction())!.complete();

  const command: TaskSyncCommand = { version: 1, operationId: uuidv7(), action: { kind: 'update', taskId: saved.task.id, data: { title: 'Downloaded edit' } } };
  await archiveTaskRejection(database, command, 'Forbidden', 403);
  const [record] = await observed(recoveries, rows => rows.length === 1);
  assert.equal(record!.reason, 'Forbidden');
  const retry = await retryRecovery(database, userId, record!.id);
  await observed(recoveries, rows => rows[0]?.retryOperationId === retry.operationId);
  const connector = taskConnector({
    credentials: async () => null, assertActive: () => {}, signal: new AbortController().signal,
    fetch: async (_path, request) => Response.json({ operationId: new Headers(request.headers).get('X-Lucidity-Operation-Id'), accepted: true }),
  });
  await connector.uploadData(database);
  await observed(recoveries, rows => rows.length === 0);
  assert.equal(await database.getNextCrudTransaction(), null);

  dispose();
  await delay(100);
  const readsBefore = taskReads;
  const changesBefore = changes;
  await database.execute(`UPDATE ps_data__tasks SET data = json_set(data, '$.title', ?) WHERE id = ?`, ['After account disposal', saved.task.id]);
  await delay(150);
  assert.equal(taskReads, readsBefore, 'Closed account listener must not refetch mounted queries');
  assert.equal(changes, changesBefore, 'Closed account listener must not refresh its status');
  assert.equal(tasks.getCurrentResult().data?.[0]?.title, 'Downloaded edit');
});
