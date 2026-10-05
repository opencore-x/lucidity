import type { AbstractPowerSyncDatabase } from '@powersync/common';
import { uuidv7 } from 'uuidv7';
import { saveTaskAction } from '../../../../apps/mobile/lib/local-sync/task-store';
import { taskListQuery } from '../../../../apps/mobile/lib/local-sync/task-queries';
import {
  recurrenceDate,
  recurrenceToday,
  refreshLocalRecurrenceClock,
} from '../../../../apps/mobile/lib/local-sync/task-recurrence';

type Database = AbstractPowerSyncDatabase;
const seriesCount = 1_100;

// This database must never receive a connector. Direct storage writes model a
// downloaded dataset without timing thousands of independent UI commands.
export async function seedPerformanceDatabase(db: Database) {
  if (
    (await db.get<{ count: number }>('SELECT COUNT(*) AS count FROM tasks'))
      .count
  )
    throw new Error('Performance fixture requires a fresh, isolated database');
  const today = recurrenceToday('UTC');
  const started = performance.now();
  const base = await saveTaskAction(
    db,
    '01900000-0000-7000-8000-0000000000c1',
    {
      kind: 'create',
      data: {
        id: uuidv7(),
        title: 'Native recurring scale',
        status: 'pending',
        priority: 500,
        dueDate: new Date(`${today}T00:00:00Z`),
        recurringFrequency: 'daily',
      },
    },
  );
  const task = JSON.parse(
    (
      await db.get<{ data: string }>(
        'SELECT data FROM ps_data__tasks WHERE id = ?',
        [base.task.id],
      )
    ).data,
  );
  const occurrence = JSON.parse(
    (
      await db.get<{ data: string }>(
        'SELECT data FROM ps_data__task_occurrences WHERE id = ?',
        [base.task.currentOccurrenceId],
      )
    ).data,
  );
  const tasks: [string, string][] = [];
  const occurrences: [string, string][] = [];
  for (let n = 1; n < seriesCount; n++) {
    const id = uuidv7();
    const firstId = uuidv7();
    tasks.push([
      id,
      JSON.stringify({
        ...task,
        title: `Native recurring scale ${n}`,
        current_occurrence_id: firstId,
      }),
    ]);
    for (let ordinal = 0; ordinal < 10; ordinal++) {
      occurrences.push([
        ordinal === 0 ? firstId : uuidv7(),
        JSON.stringify({
          ...occurrence,
          task_id: id,
          ordinal,
          due_date: recurrenceDate(today, 'daily', ordinal),
          scheduled_date: recurrenceDate(today, 'daily', ordinal),
        }),
      ]);
    }
  }
  await db.writeTransaction(async (tx) => {
    await tx.executeBatch(
      'INSERT INTO ps_data__tasks(id, data) VALUES (?, ?)',
      tasks,
    );
    await tx.executeBatch(
      'INSERT INTO ps_data__task_occurrences(id, data) VALUES (?, ?)',
      occurrences,
    );
  });
  return { seedMs: performance.now() - started, recurrenceToday: today };
}

export async function measurePerformanceDatabase(db: Database) {
  const query = taskListQuery({ projectId: null, rootOnly: true, limit: 50 });
  const samples: number[] = [];
  for (let sample = 0; sample < 3; sample++) {
    const started = performance.now();
    const rows = await db.getAll(query.sql, query.parameters);
    samples.push(performance.now() - started);
    if (rows.length !== 50)
      throw new Error('Performance query did not return 50 rows');
  }
  const pendingBefore = (await db.getCrudBatch(1_000))?.crud.length ?? 0;
  let clockSqlStatements = 0;
  const instrumented = new Proxy(db, {
    get(target, key, receiver) {
      if (key === 'writeTransaction') {
        return (run: Parameters<Database['writeTransaction']>[0]) =>
          target.writeTransaction((tx) =>
            run(
              new Proxy(tx, {
                get(transaction, method, context) {
                  const value = Reflect.get(transaction, method, context);
                  if (typeof value !== 'function') return value;
                  return (...args: unknown[]) => {
                    if (
                      ['execute', 'get', 'getOptional', 'getAll'].includes(
                        String(method),
                      )
                    )
                      clockSqlStatements++;
                    return Reflect.apply(value, transaction, args);
                  };
                },
              }),
            ),
          );
      }
      const value = Reflect.get(target, key, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const started = performance.now();
  await refreshLocalRecurrenceClock(instrumented);
  const clockRefreshMs = performance.now() - started;
  if (clockSqlStatements > 7)
    throw new Error(`Clock refresh used ${clockSqlStatements} SQL statements`);
  if (((await db.getCrudBatch(1_000))?.crud.length ?? 0) !== pendingBefore)
    throw new Error('Clock refresh unexpectedly added sync commands');
  const dataset = await db.get<{
    tasks: number;
    occurrences: number;
    derivedOccurrences: number;
  }>(
    `SELECT (SELECT COUNT(*) FROM tasks) AS tasks,
      (SELECT COUNT(*) FROM task_occurrences) AS occurrences,
      (SELECT COUNT(*) FROM task_derived_occurrences) AS derivedOccurrences`,
  );
  if (dataset.tasks !== seriesCount || dataset.occurrences < 11_000)
    throw new Error('Performance dataset is smaller than expected');
  return {
    dataset,
    first50RowsAfterReopenMs: samples[0],
    subsequent50RowQueryMs: samples.slice(1),
    clockRefreshMs,
    clockSqlStatements,
    sqliteVersion: (
      await db.get<{ version: string }>('SELECT sqlite_version() AS version')
    ).version,
    scope:
      'Simulator/emulator observation; first query after reopening SQLite, with OS caches retained. Current-day recurrence refresh. Separate database never connected to a sync service.',
  };
}
