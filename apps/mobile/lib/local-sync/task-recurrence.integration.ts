import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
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
} from './task-store';
import { occurrenceFromRow, taskFromRow } from './task-rows';
import {
  milestoneProgressQuery,
  taskCountsByProjectQuery,
  taskOccurrencesQuery,
  pendingTaskCommandsQuery,
  taskListQuery,
  taskOccurrenceQuery,
  taskQuery,
} from './task-queries';
import {
  localOccurrenceReminder,
  recurrenceDate,
  recurrenceToday,
  refreshLocalRecurrenceClock,
} from './task-recurrence';

const userId = '01900000-0000-7000-8000-0000000000a1';
async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-recurrence-'));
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

test('new repeating tasks complete and reopen captured occurrences offline after restart', async (t) => {
  const f = await fixture(t);
  const today = recurrenceToday('UTC');
  const anchor = recurrenceDate(today, 'daily', -2);
  const created = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Offline daily',
      priority: 500,
      status: 'pending',
      dueDate: new Date(`${anchor}T00:00:00Z`),
      recurringFrequency: 'daily',
      recurrenceTimeZone: 'UTC',
    },
  });
  assert.equal(created.task.recurrenceVersion, 1);
  assert.equal(created.task.dueDate?.toISOString().slice(0, 10), today);
  const captured = created.task.currentOccurrenceId!;
  const completed = await saveTaskAction(f.database, userId, {
    kind: 'complete',
    taskId: created.task.id,
    state: 'completed',
    occurrenceId: captured,
  });
  assert.notEqual(completed.task.currentOccurrenceId, captured);
  assert.equal(completed.task.status, 'pending');
  assert.equal(
    completed.task.dueDate?.toISOString().slice(0, 10),
    recurrenceDate(today, 'daily', 1),
  );
  await f.reopen();
  const history = occurrenceFromRow(
    await f.database.get('SELECT * FROM task_occurrences WHERE id = ?', [
      captured,
    ]),
  );
  assert.equal(history.state, 'completed');
  const reopened = await saveTaskAction(f.database, userId, {
    kind: 'complete',
    taskId: created.task.id,
    state: 'pending',
    occurrenceId: captured,
  });
  assert.equal(reopened.task.currentOccurrenceId, captured);
  const pending = await f.database.getAll<{ data: string }>(
    'SELECT data FROM ps_crud',
  );
  const metadata = pending
    .map((row) => JSON.parse(row.data).metadata)
    .filter(Boolean)
    .map((raw) => JSON.parse(raw));
  const command = metadata.find(
    (row) => row.operationId === completed.operationId,
  );
  assert.deepEqual(command.action.occurrenceIdentity, {
    version: 1,
    ordinal: 2,
  });
  const old = occurrenceFromRow(
    await f.database.get(
      'SELECT * FROM task_occurrences WHERE task_id = ? AND ordinal = 0',
      [created.task.id],
    ),
  );
  const past = await saveTaskAction(f.database, userId, {
    kind: 'occurrence',
    taskId: created.task.id,
    occurrenceId: old.id,
    data: { state: 'completed' },
  });
  assert.equal(past.task.currentOccurrenceId, captured);
});

test('series edits cancel future occurrences while preserving past history and changing the captured version', async (t) => {
  const f = await fixture(t);
  const today = recurrenceToday('UTC'),
    anchor = recurrenceDate(today, 'daily', -1);
  const created = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Series',
      priority: 500,
      status: 'pending',
      dueDate: new Date(`${anchor}T00:00:00Z`),
      recurringFrequency: 'daily',
    },
  });
  const prior = created.task.currentOccurrenceId!;
  const moved = await saveTaskAction(f.database, userId, {
    kind: 'update',
    taskId: created.task.id,
    data: {
      dueDate: new Date(`${recurrenceDate(today, 'daily', 3)}T00:00:00Z`),
    },
  });
  assert.equal(moved.task.recurrenceVersion, 2);
  assert.equal(
    (
      await f.database.get<{ state: string }>(
        'SELECT state FROM task_occurrences WHERE id = ?',
        [prior],
      )
    ).state,
    'cancelled',
  );
  assert.equal(
    (
      await f.database.get<{ state: string }>(
        'SELECT state FROM task_occurrences WHERE task_id = ? AND version = 1 AND ordinal = 0',
        [created.task.id],
      )
    ).state,
    'pending',
  );
  await assert.rejects(
    saveTaskAction(f.database, userId, {
      kind: 'complete',
      taskId: created.task.id,
      state: 'completed',
      occurrenceId: prior,
    }),
    /cancelled/,
  );
});

test('offline calendar passage changes current task reads without adding upload work', async (t) => {
  const f = await fixture(t);
  const today = recurrenceToday('Asia/Kolkata');
  const created = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Tomorrow locally',
      priority: 500,
      status: 'pending',
      dueDate: new Date(`${today}T00:00:00Z`),
      recurringFrequency: 'daily',
      recurrenceTimeZone: 'Asia/Kolkata',
    },
  });
  const before = await f.database.getAll('SELECT * FROM ps_crud');
  const tomorrow = recurrenceDate(today, 'daily', 1);
  await refreshLocalRecurrenceClock(
    f.database,
    new Date(`${tomorrow}T08:00:00Z`),
  );
  const query = taskQuery(created.task.id);
  const projected = taskFromRow(
    await f.database.get(query.sql, query.parameters),
  );
  assert.equal(projected.dueDate?.toISOString().slice(0, 10), tomorrow);
  assert.notEqual(
    projected.currentOccurrenceId,
    created.task.currentOccurrenceId,
  );
  assert.deepEqual(await f.database.getAll('SELECT * FROM ps_crud'), before);
  const yesterdayQuery = taskListQuery({
    dueBefore: new Date(`${today}T23:59:59Z`),
  });
  assert.equal(
    (await f.database.getAll(yesterdayQuery.sql, yesterdayQuery.parameters))
      .length,
    0,
  );
});

test('provisional occurrence aliases keep Undo valid after a canonical server UUID arrives', async (t) => {
  const f = await fixture(t);
  const today = recurrenceToday('UTC');
  const created = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Identity',
      priority: 500,
      status: 'pending',
      dueDate: new Date(`${today}T00:00:00Z`),
      recurringFrequency: 'daily',
    },
  });
  const provisional = created.task.currentOccurrenceId!,
    canonical = uuidv7();
  // The production download replaces a provisional row at its checkpoint; reproduce that identity transition.
  const row = await f.database.get<{ data: string }>(
    'SELECT data FROM ps_data__task_occurrences WHERE id = ?',
    [provisional],
  );
  await f.database.writeTransaction(async (tx) => {
    await tx.execute('DELETE FROM ps_data__task_occurrences WHERE id = ?', [
      provisional,
    ]);
    await tx.execute(
      'INSERT INTO ps_data__task_occurrences(id, data) VALUES (?, ?)',
      [canonical, row.data],
    );
  });
  const query = taskOccurrenceQuery(created.task.id, provisional);
  assert.equal(
    (await f.database.get<{ id: string }>(query.sql, query.parameters)).id,
    canonical,
  );
  await saveTaskAction(f.database, userId, {
    kind: 'complete',
    taskId: created.task.id,
    state: 'completed',
    occurrenceId: provisional,
  });
  assert.equal(
    (
      await f.database.get<{ state: string }>(
        'SELECT state FROM task_occurrences WHERE id = ?',
        [canonical],
      )
    ).state,
    'completed',
  );
});

test('calendar projection clamps from the original anchor and matches timezone reminder rules', () => {
  assert.equal(recurrenceDate('2028-01-31', 'monthly', 1), '2028-02-29');
  assert.equal(recurrenceDate('2028-01-31', 'monthly', 2), '2028-03-31');
  assert.equal(recurrenceDate('2028-02-29', 'yearly', 1), '2029-02-28');
  assert.equal(recurrenceDate('2028-02-29', 'yearly', 4), '2032-02-29');
  assert.equal(
    localOccurrenceReminder(
      '2026-10-06',
      { daysBefore: 1, time: '22:00' },
      'Asia/Kolkata',
    )?.toISOString(),
    '2026-10-05T16:30:00.000Z',
  );
  assert.equal(
    localOccurrenceReminder(
      '2026-11-01',
      { daysBefore: 0, time: '01:30' },
      'America/New_York',
    )?.toISOString(),
    '2026-11-01T06:30:00.000Z',
  );
  assert.equal(
    localOccurrenceReminder(
      '2026-03-08',
      { daysBefore: 0, time: '02:30' },
      'America/New_York',
    )?.toISOString(),
    '2026-03-08T07:30:00.000Z',
  );
});

test('project, milestone and subtask progress use the same current occurrence as task rows', async (t) => {
  const f = await fixture(t);
  const today = recurrenceToday('UTC');
  const project = await saveProjectAction(f.database, userId, {
    kind: 'create_project',
    data: {
      id: uuidv7(),
      name: 'Progress',
      isArchived: false,
      aiReviewDepth: 'none',
    },
  });
  const milestone = await saveMilestoneAction(f.database, userId, {
    kind: 'create_milestone',
    data: { id: uuidv7(), name: 'Next', projectId: project.project.id },
  });
  const parent = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Parent',
      projectId: project.project.id,
      milestoneId: milestone.milestone.id,
      status: 'pending',
      priority: 500,
    },
  });
  const repeating = [];
  for (const parentTaskId of [parent.task.id, undefined]) {
    const created = await saveTaskAction(f.database, userId, {
      kind: 'create',
      data: {
        id: uuidv7(),
        title: 'Repeating',
        projectId: project.project.id,
        milestoneId: milestone.milestone.id,
        parentTaskId,
        status: 'pending',
        priority: 500,
        dueDate: new Date(`${today}T00:00:00Z`),
        recurringFrequency: 'daily',
      },
    });
    repeating.push(created.task.id);
  }
  for (const id of repeating)
    await f.database.execute(
      `UPDATE ps_data__tasks SET data = json_set(data, '$.status', 'completed') WHERE id = ?`,
      [id],
    );
  await refreshLocalRecurrenceClock(
    f.database,
    new Date(`${recurrenceDate(today, 'daily', 1)}T12:00:00Z`),
  );
  const counts = taskCountsByProjectQuery(),
    progress = milestoneProgressQuery(milestone.milestone.id),
    parentQuery = taskQuery(parent.task.id);
  assert.equal(
    (await f.database.get<{ completed: number }>(counts.sql, counts.parameters))
      .completed,
    0,
  );
  assert.equal(
    (
      await f.database.get<{ percent: number }>(
        progress.sql,
        progress.parameters,
      )
    ).percent,
    0,
  );
  assert.equal(
    taskFromRow(await f.database.get(parentQuery.sql, parentQuery.parameters))
      .subtaskCompleted,
    0,
  );
});

test('a long offline interval derives the current occurrence without uploads and promotes only the user action', async (t) => {
  const f = await fixture(t);
  const today = recurrenceToday('UTC');
  const created = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Long trip',
      status: 'pending',
      priority: 500,
      dueDate: new Date(`${today}T00:00:00Z`),
      recurringFrequency: 'daily',
    },
  });
  const before = await f.database.getAll('SELECT * FROM ps_crud');
  const later = recurrenceDate(today, 'daily', 100),
    future = new Date(`${later}T12:00:00Z`);
  t.mock.timers.enable({ apis: ['Date'], now: future });
  await refreshLocalRecurrenceClock(f.database, future);
  const query = taskQuery(created.task.id);
  const current = taskFromRow(
    await f.database.get(query.sql, query.parameters),
  );
  assert.equal(current.dueDate?.toISOString().slice(0, 10), later);
  assert.notEqual(
    current.currentOccurrenceId,
    created.task.currentOccurrenceId,
  );
  assert.deepEqual(await f.database.getAll('SELECT * FROM ps_crud'), before);
  const historyQuery = taskOccurrencesQuery(created.task.id);
  assert.equal(
    (
      await f.database.get<{ id: string }>(
        historyQuery.sql,
        historyQuery.parameters,
      )
    ).id,
    current.currentOccurrenceId,
  );
  await f.reopen();
  const saved = await saveTaskAction(f.database, userId, {
    kind: 'complete',
    taskId: created.task.id,
    state: 'completed',
  });
  assert.equal(
    saved.task.dueDate?.toISOString().slice(0, 10),
    recurrenceDate(later, 'daily', 1),
  );
  const promoted = await f.database.get<{ state: string; ordinal: number }>(
    'SELECT state, ordinal FROM task_occurrences WHERE id = ?',
    [current.currentOccurrenceId],
  );
  assert.deepEqual(promoted, { state: 'completed', ordinal: 100 });
  const count = pendingTaskCommandsQuery();
  assert.equal(
    (await f.database.get<{ count: number }>(count.sql, count.parameters))
      .count,
    2,
  );
});

test('derived occurrences become unreadable immediately after a remote series change or task revocation', async (t) => {
  const f = await fixture(t);
  const today = recurrenceToday('UTC');
  const created = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Private series',
      status: 'pending',
      priority: 500,
      dueDate: new Date(`${today}T00:00:00Z`),
      recurringFrequency: 'daily',
    },
  });
  const future = new Date(`${recurrenceDate(today, 'daily', 100)}T12:00:00Z`);
  await refreshLocalRecurrenceClock(f.database, future);
  const derived = await f.database.get<{ id: string }>(
    'SELECT id FROM task_derived_occurrences WHERE task_id = ?',
    [created.task.id],
  );
  const query = taskOccurrenceQuery(created.task.id, derived.id);
  assert.equal(
    (await f.database.getAll(query.sql, query.parameters)).length,
    1,
  );
  // A second device replaces the recurrence rule in a sync checkpoint.
  await f.database.execute(
    `UPDATE ps_data__tasks SET data = json_set(data, '$.recurrence_version', 2) WHERE id = ?`,
    [created.task.id],
  );
  assert.equal(
    (await f.database.getAll(query.sql, query.parameters)).length,
    0,
  );
  await refreshLocalRecurrenceClock(f.database, future);
  assert.equal(
    (
      await f.database.getAll(
        'SELECT id FROM task_derived_occurrences WHERE version = 1',
      )
    ).length,
    0,
  );
  const replacement = await f.database.get<{ id: string }>(
    'SELECT id FROM task_derived_occurrences WHERE task_id = ?',
    [created.task.id],
  );
  await f.database.execute('DELETE FROM ps_data__tasks WHERE id = ?', [
    created.task.id,
  ]);
  const replacementQuery = taskOccurrenceQuery(created.task.id, replacement.id);
  assert.equal(
    (await f.database.getAll(replacementQuery.sql, replacementQuery.parameters))
      .length,
    0,
  );
  const history = taskOccurrencesQuery(created.task.id);
  assert.equal(
    (await f.database.getAll(history.sql, history.parameters)).length,
    0,
  );
  await refreshLocalRecurrenceClock(f.database, future);
  assert.equal(
    (await f.database.getAll('SELECT id FROM task_derived_occurrences')).length,
    0,
  );
});

test('clock refresh keeps SQLite round trips bounded for 1100 active series and emits no changes when current', async (t) => {
  const f = await fixture(t);
  const today = recurrenceToday('UTC');
  const base = await saveTaskAction(f.database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Recurring scale',
      status: 'pending',
      priority: 500,
      dueDate: new Date(`${today}T00:00:00Z`),
      recurringFrequency: 'daily',
    },
  });
  const taskData = JSON.parse(
    (
      await f.database.get<{ data: string }>(
        'SELECT data FROM ps_data__tasks WHERE id = ?',
        [base.task.id],
      )
    ).data,
  );
  const occurrenceData = JSON.parse(
    (
      await f.database.get<{ data: string }>(
        'SELECT data FROM ps_data__task_occurrences WHERE id = ?',
        [base.task.currentOccurrenceId],
      )
    ).data,
  );
  const tasks: [string, string][] = [],
    occurrences: [string, string][] = [];
  for (let n = 1; n < 1100; n++) {
    const id = uuidv7(),
      firstId = uuidv7();
    tasks.push([
      id,
      JSON.stringify({ ...taskData, current_occurrence_id: firstId }),
    ]);
    for (let ordinal = 0; ordinal < 10; ordinal++)
      occurrences.push([
        ordinal === 0 ? firstId : uuidv7(),
        JSON.stringify({
          ...occurrenceData,
          task_id: id,
          ordinal,
          due_date: recurrenceDate(today, 'daily', ordinal),
          scheduled_date: recurrenceDate(today, 'daily', ordinal),
        }),
      ]);
  }
  await f.database.writeTransaction(async (tx) => {
    await tx.executeBatch(
      'INSERT INTO ps_data__tasks(id, data) VALUES (?, ?)',
      tasks,
    );
    await tx.executeBatch(
      'INSERT INTO ps_data__task_occurrences(id, data) VALUES (?, ?)',
      occurrences,
    );
  });
  // Let the fixture's earlier update notifications drain before observing no-op refreshes.
  await new Promise((resolve) => setTimeout(resolve, 100));
  let changes = 0;
  const dispose = f.database.onChange(
    {
      onChange: () => {
        changes++;
      },
    },
    { throttleMs: 1, triggerImmediate: false },
  );
  t.after(dispose);
  const original = f.database.writeTransaction.bind(f.database);
  let queries = 0;
  const mocked = t.mock.method(
    f.database,
    'writeTransaction',
    (run: Parameters<typeof original>[0]) =>
      original((tx) =>
        run(
          new Proxy(tx, {
            get(target, key, receiver) {
              const value = Reflect.get(target, key, receiver);
              if (typeof value !== 'function') return value;
              return (...args: unknown[]) => {
                if (
                  ['execute', 'get', 'getOptional', 'getAll'].includes(
                    String(key),
                  )
                )
                  queries++;
                return Reflect.apply(value, target, args);
              };
            },
          }),
        ),
      ),
  );
  const before = performance.now();
  await refreshLocalRecurrenceClock(f.database);
  const refreshMs = performance.now() - before;
  mocked.mock.restore();
  assert.ok(queries <= 7, `Expected bounded SQL statements, got ${queries}`);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(changes, 0);
  const query = taskListQuery({ projectId: null, rootOnly: true, limit: 50 });
  const start = performance.now();
  assert.equal(
    (await f.database.getAll(query.sql, query.parameters)).length,
    50,
  );
  t.diagnostic(
    `1100 series / 11036 occurrences: refresh ${refreshMs.toFixed(1)} ms in ${queries} SQL statements; first 50 task rows ${(performance.now() - start).toFixed(1)} ms (desktop, not a phone benchmark).`,
  );
});
