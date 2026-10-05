import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Schema, Table, column } from '@powersync/common';
import { PowerSyncDatabase } from '@powersync/node';
import { uuidv7 } from 'uuidv7';
import { taskColumns, taskSyncSchema } from './task-schema';
import { taskFromRow } from './task-rows';
import { recoveryFromRow } from './task-recovery';
import { taskConnector } from './task-connector';

test('upgrading the original task schema retains queued command identities and old recoveries', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-schema-upgrade-'));
  const databaseOptions = { dbFilename: join(directory, 'tasks.sqlite') };
  const { assignee: _assignee, ...originalColumns } = taskColumns;
  const original = new Schema({
    tasks: new Table(
      { ...originalColumns, position: column.integer },
      {
        trackMetadata: true,
        indexes: {
          project: ['project_id'],
          parent: ['parent_task_id'],
          milestone: ['milestone_id'],
        },
      },
    ),
    task_sync_recoveries: new Table(
      {
        command: column.text,
        reason: column.text,
        status: column.integer,
        created_at: column.text,
      },
      { localOnly: true },
    ),
  });
  let database = new PowerSyncDatabase({
    schema: original,
    database: databaseOptions,
  });
  await database.init();
  t.after(async () => {
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });
  const taskId = uuidv7(),
    operationId = uuidv7(),
    userId = uuidv7();
  const command = JSON.stringify({
    version: 1,
    operationId,
    action: {
      kind: 'create',
      data: {
        id: taskId,
        title: 'Before upgrade',
        status: 'pending',
        priority: 500,
      },
    },
  });
  await database.execute(
    `INSERT INTO tasks(id, user_id, title, status, priority, previous_identifiers, capture_revision, recurrence_time_zone, recurrence_version, total_elapsed_seconds, created_at, updated_at, _metadata)
    VALUES (?, ?, 'Before upgrade', 'pending', 500, '[]', 0, 'UTC', 0, 0, ?, ?, ?)`,
    [
      taskId,
      userId,
      new Date().toISOString(),
      new Date().toISOString(),
      command,
    ],
  );
  await database.execute(
    'INSERT INTO task_sync_recoveries(id, command, reason, status, created_at) VALUES (?, ?, ?, ?, ?)',
    [uuidv7(), command, 'Earlier rejection', 403, new Date().toISOString()],
  );
  await database.close();
  database = new PowerSyncDatabase({
    schema: taskSyncSchema,
    database: databaseOptions,
  });
  await database.init();
  const task = taskFromRow(
    await database.get('SELECT * FROM tasks WHERE id = ?', [taskId]),
  );
  assert.equal(task.title, 'Before upgrade');
  assert.equal(task.assignee, null);
  const pending = await database.getNextCrudTransaction();
  assert.equal(pending?.crud[0].metadata, command);
  const recovery = recoveryFromRow(
    await database.get('SELECT * FROM task_sync_recoveries'),
  );
  assert.equal(recovery.snapshot, null);
  assert.equal(recovery.retryOperationId, null);
  const sender = taskConnector({
    assertActive() {},
    signal: new AbortController().signal,
    credentials: async () => null,
    fetch: async (_path, request) => {
      assert.equal(
        new Headers(request.headers).get('X-Lucidity-Operation-Id'),
        operationId,
      );
      assert.equal(JSON.parse(request.body as string).id, taskId);
      return Response.json({ operationId, accepted: true });
    },
  });
  await sender.uploadData(database);
  assert.equal(await database.getNextCrudTransaction(), null);
  assert.equal(
    (await database.getAll('SELECT * FROM task_sync_recoveries')).length,
    1,
  );
});
