import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PowerSyncDatabase } from '@powersync/node';
import { uuidv7 } from 'uuidv7';
import { taskSyncSchema } from './task-schema';
import {
  saveTaskAction,
  saveProjectAction,
  saveMilestoneAction,
  saveTaskReorder,
} from './task-store';
import { taskConnector } from './task-connector';

const userId = '01900000-0000-7000-8000-0000000000a1';
test('offline project, milestone and task dependencies upload in order after reopening SQLite', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-context-'));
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
  const project = await saveProjectAction(database, userId, {
    kind: 'create_project',
    data: {
      id: uuidv7(),
      name: 'Offline project',
      isArchived: false,
      aiReviewDepth: 'light',
    },
  });
  const milestone = await saveMilestoneAction(database, userId, {
    kind: 'create_milestone',
    data: {
      id: uuidv7(),
      projectId: project.project.id,
      name: 'Offline milestone',
    },
  });
  const first = await saveTaskAction(database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'First',
      projectId: project.project.id,
      milestoneId: milestone.milestone.id,
      status: 'pending',
      priority: 500,
    },
  });
  const second = await saveTaskAction(database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Second',
      projectId: project.project.id,
      milestoneId: milestone.milestone.id,
      status: 'pending',
      priority: 500,
    },
  });
  const reordered = await saveTaskReorder(database, userId, [
    second.task.id,
    first.task.id,
  ]);
  await database.close();
  database = await open();
  const ids = (
    await database.getAll<{ id: string }>(
      'SELECT id FROM tasks ORDER BY position',
    )
  ).map((row) => row.id);
  assert.deepEqual(ids, [second.task.id, first.task.id]);
  const requests: {
    path: string;
    body: Record<string, unknown>;
    id: string;
  }[] = [];
  const sender = taskConnector({
    assertActive() {},
    signal: new AbortController().signal,
    credentials: async () => null,
    fetch: async (path, request) => {
      const id = new Headers(request.headers).get('X-Lucidity-Operation-Id')!;
      requests.push({ path, id, body: JSON.parse(request.body as string) });
      return Response.json({ operationId: id, accepted: true });
    },
  });
  while (await database.getNextCrudTransaction())
    await sender.uploadData(database);
  assert.deepEqual(
    requests.map((row) => row.path),
    [
      '/api/projects',
      '/api/milestones',
      '/api/tasks',
      '/api/tasks',
      '/api/tasks/reorder',
    ],
  );
  assert.equal(requests[0].body.id, project.project.id);
  assert.equal(requests[1].body.projectId, project.project.id);
  assert.equal(requests[2].body.milestoneId, milestone.milestone.id);
  assert.equal(requests[4].id, reordered.operationId);
  assert.equal(requests.length, 5);
});
