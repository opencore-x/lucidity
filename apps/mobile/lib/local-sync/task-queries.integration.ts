import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PowerSyncDatabase } from '@powersync/node';
import { uuidv7 } from 'uuidv7';
import { taskColumns, taskSyncSchema } from './task-schema';
import { saveTaskAction } from './task-store';
import {
  milestoneFromRow,
  occurrenceFromRow,
  projectFromRow,
  taskFromRow,
} from './task-rows';
import {
  milestoneProgressQuery,
  projectQuery,
  taskCountsByProjectQuery,
  taskListQuery,
  taskQuery,
  taskSearchQuery,
  taskTrashQuery,
  type LocalQuery,
} from './task-queries';

const userId = '01900000-0000-7000-8000-0000000000a1';

test('local queries keep list scopes, literal search, Trash and progress independent of the network', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-local-queries-'));
  const database = new PowerSyncDatabase({
    schema: taskSyncSchema,
    database: { dbFilename: join(directory, 'tasks.sqlite') },
  });
  await database.init();
  t.after(async () => {
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });
  const read = (q: LocalQuery) =>
    database.getAll<Record<string, unknown>>(q.sql, q.parameters);
  const projectId = uuidv7(),
    milestoneId = uuidv7();
  await database.execute(
    `INSERT INTO projects(id, user_id, name, is_archived, ai_review_depth, visibility, previous_keys, created_at, updated_at, user_access)
    VALUES (?, ?, 'Example', 0, 'light', 'shared', '[]', ?, ?, 'owner')`,
    [projectId, userId, new Date().toISOString(), new Date().toISOString()],
  );
  await database.execute(
    'INSERT INTO project_access(id, user_access) VALUES (?, ?)',
    [projectId, 'edit'],
  );
  await database.execute(
    'INSERT INTO milestones(id, project_id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [
      milestoneId,
      projectId,
      userId,
      'Milestone',
      new Date().toISOString(),
      new Date().toISOString(),
    ],
  );
  const parent = await saveTaskAction(database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: '100% offline',
      status: 'pending',
      priority: 500,
      projectId,
      milestoneId,
      dueDate: new Date('2026-10-06T00:00:00Z'),
    },
  });
  const child = await saveTaskAction(database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Child',
      status: 'completed',
      priority: 500,
      projectId,
      milestoneId,
      parentTaskId: parent.task.id,
    },
  });
  await saveTaskAction(database, userId, {
    kind: 'create',
    data: { id: uuidv7(), title: 'Inbox', status: 'pending', priority: 500 },
  });
  const scoped = (
    await read(
      taskListQuery({
        projectId,
        rootOnly: true,
        open: true,
        dueBefore: new Date('2026-10-06T23:59:59Z'),
      }),
    )
  ).map(taskFromRow);
  assert.deepEqual(
    scoped.map((task) => task.id),
    [parent.task.id],
  );
  assert.equal(scoped[0].subtaskTotal, 1);
  assert.equal(scoped[0].subtaskCompleted, 1);
  assert.equal((await read(taskListQuery({ projectId: null }))).length, 1);
  assert.equal((await read(taskListQuery({ milestoneId }))).length, 2);
  assert.equal((await read(taskSearchQuery('%'))).length, 1);
  assert.equal((await read(taskSearchQuery('_'))).length, 0);
  assert.equal((await read(taskSearchQuery(''))).length, 0);
  assert.equal(
    (await read(milestoneProgressQuery(milestoneId)))[0].percent,
    50,
  );
  assert.equal(
    (await read(taskCountsByProjectQuery())).find(
      (row) => row.projectId === projectId,
    )?.total,
    1,
  );
  await database.execute(
    'UPDATE project_access SET user_access = ? WHERE id = ?',
    ['view', projectId],
  );
  assert.equal(
    projectFromRow((await read(projectQuery(projectId)))[0]).userAccess,
    'view',
  );
  await database.execute(
    'UPDATE project_access SET user_access = ? WHERE id = ?',
    ['edit', projectId],
  );
  await saveTaskAction(database, userId, {
    kind: 'trash',
    taskId: child.task.id,
  });
  assert.equal((await read(taskQuery(child.task.id))).length, 0);
  assert.equal((await read(taskQuery(child.task.id, true))).length, 1);
  assert.equal((await read(taskTrashQuery())).length, 1);
  assert.equal((await read(taskListQuery({ projectId, limit: 1 }))).length, 1);
});

test('downloaded timestamps preserve UTC while occurrence dates stay date-only', () => {
  const id = uuidv7();
  const milestone = milestoneFromRow({
    id,
    user_id: userId,
    project_id: uuidv7(),
    name: 'Release',
    description: null,
    due_date: '2026-10-06 12:30:00',
    created_at: '2026-10-01 00:00:00',
    updated_at: '2026-10-02 00:00:00',
  });
  assert.equal(milestone.dueDate?.toISOString(), '2026-10-06T12:30:00.000Z');
  const occurrence = occurrenceFromRow({
    id,
    task_id: uuidv7(),
    version: 1,
    ordinal: 0,
    scheduled_date: '2026-10-06',
    due_date: '2026-10-07',
    state: 'pending',
    reminder_at: null,
    one_time_reminder_at: null,
    completed_at: null,
    created_at: '2026-10-01T00:00:00+00:00',
  });
  assert.equal(occurrence.dueDate, '2026-10-07');
});

test('downloaded SQL nulls keep personal projects and root tasks visible without changing literal text', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-download-nulls-'));
  const database = new PowerSyncDatabase({
    schema: taskSyncSchema,
    database: { dbFilename: join(directory, 'tasks.sqlite') },
  });
  await database.init();
  t.after(async () => {
    await database.close();
    await rm(directory, { recursive: true, force: true });
  });
  const projectId = uuidv7();
  const taskId = uuidv7();
  const timestamp = '2026-10-06T12:30:00';
  // Populate the synced backing rows as a download does, bypassing local CRUD.
  // The service acceptance separately verifies JSON extraction produces these
  // SQL nulls instead of the strings "null" or numeric zero.
  await database.execute(
    'INSERT INTO ps_data__projects(id, data) VALUES (?, ?)',
    [
      projectId,
      JSON.stringify({
        user_id: userId,
        organization_id: null,
        name: 'Personal',
        key: null,
        previous_keys: '[]',
        color: null,
        description: 'null',
        is_archived: 0,
        ai_review_depth: 'light',
        visibility: 'private',
        created_at: timestamp,
        updated_at: timestamp,
      }),
    ],
  );
  await database.execute('INSERT INTO ps_data__tasks(id, data) VALUES (?, ?)', [
    taskId,
    JSON.stringify({
      ...Object.fromEntries(Object.keys(taskColumns).map((key) => [key, null])),
      user_id: userId,
      project_id: projectId,
      title: 'null',
      description: 'null',
      status: 'pending',
      priority: 500,
      previous_identifiers: '[]',
      capture_revision: 0,
      recurrence_version: 0,
      recurrence_time_zone: 'UTC',
      total_elapsed_seconds: 0,
      created_at: timestamp,
      updated_at: timestamp,
    }),
  ]);
  const projectSql = projectQuery(projectId);
  const project = projectFromRow(
    await database.get(projectSql.sql, projectSql.parameters),
  );
  assert.equal(project.organizationId, null);
  assert.equal(project.description, 'null');
  const recent = taskListQuery({ recent: true, rootOnly: true });
  const tasks = (
    await database.getAll<Record<string, unknown>>(
      recent.sql,
      recent.parameters,
    )
  ).map(taskFromRow);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, taskId);
  assert.equal(tasks[0].title, 'null');
  assert.equal(tasks[0].description, 'null');
  assert.equal(tasks[0].parentTaskId, null);
  assert.equal(tasks[0].deletedAt, null);
  assert.equal(tasks[0].position, null);
  assert.equal(tasks[0].taskNumber, null);
  assert.equal(tasks[0].dueDate, null);
  assert.equal(tasks[0].assignee, null);
  assert.equal(await database.getNextCrudTransaction(), null);
});
