import {
  Schema,
  Table,
  column,
  type AbstractPowerSyncDatabase,
} from '@powersync/common';
import { uuidv7 } from 'uuidv7';
import { taskColumns } from '../../../../apps/mobile/lib/local-sync/task-schema';
import { taskConnector } from '../../../../apps/mobile/lib/local-sync/task-connector';
import { recoveryFromRow } from '../../../../apps/mobile/lib/local-sync/task-recovery';
import { saveTaskAction } from '../../../../apps/mobile/lib/local-sync/task-store';
import { taskFromRow } from '../../../../apps/mobile/lib/local-sync/task-rows';

// Matches the original task/recovery shape tested by task-schema.integration.ts.
// This database is separate from every account and never receives a sync stream.
const { assignee: _assignee, ...originalColumns } = taskColumns;
export const originalTaskSchema = new Schema({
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

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const userId = '01900000-0000-7000-8000-0000000000a1';

export async function runUpgradeAcceptance(
  db: AbstractPowerSyncDatabase,
  config: { phase: string; endpoint: string },
) {
  const preparing = config.phase === 'upgrade-prepare';
  check(
    preparing || config.phase === 'upgrade-restart',
    'Unknown upgrade phase',
  );
  const checks: string[] = [];
  if (preparing) {
    check(
      (await db.getAll('SELECT id FROM tasks')).length === 0,
      'Upgrade fixture must start empty',
    );
    const taskId = uuidv7();
    const operationId = uuidv7();
    const command = JSON.stringify({
      version: 1,
      operationId,
      action: {
        kind: 'create',
        data: {
          id: taskId,
          title: 'Before native schema upgrade',
          status: 'pending',
          priority: 500,
        },
      },
    });
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO tasks(id, user_id, title, status, priority, previous_identifiers, capture_revision, recurrence_time_zone, recurrence_version, total_elapsed_seconds, created_at, updated_at, _metadata)
      VALUES (?, ?, 'Before native schema upgrade', 'pending', 500, '[]', 0, 'UTC', 0, 0, ?, ?, ?)`,
      [taskId, userId, now, now, command],
    );
    await db.execute(
      'INSERT INTO task_sync_recoveries(id, command, reason, status, created_at) VALUES (?, ?, ?, ?, ?)',
      [uuidv7(), command, 'Legacy recovery fixture', 403, now],
    );
  }

  const oldRecovery = await db.get<{ command: string }>(
    'SELECT * FROM task_sync_recoveries',
  );
  const command = JSON.parse(oldRecovery.command);
  const queued = await db.getNextCrudTransaction();
  check(
    queued?.crud.length === 1,
    'Expected one retained upload before replay',
  );
  check(
    queued.crud[0].metadata === oldRecovery.command,
    'Schema upgrade changed the exact queued command',
  );
  check(
    queued.crud[0].id === command.action.data.id,
    'Schema upgrade changed the pending task identity',
  );
  const sender = taskConnector({
    credentials: async () => null,
    assertActive() {},
    signal: new AbortController().signal,
    fetch: (path, options) => {
      const headers = new Headers(options.headers);
      headers.set(
        'X-Native-Fixture',
        preparing ? 'upgrade-lost-response' : 'normal',
      );
      return fetch(config.endpoint + path, { ...options, headers });
    },
  });

  if (preparing) {
    let failed = false;
    try {
      await sender.uploadData(db);
    } catch {
      failed = true;
    }
    check(failed, 'Dropped acknowledgment unexpectedly completed the upload');
    check(
      (await db.getNextCrudTransaction())?.crud[0].metadata ===
        oldRecovery.command,
      'Lost acknowledgment removed the pre-upgrade pending intent',
    );
    checks.push(
      'legacy native schema with queued command and recovery',
      'dropped acknowledgment remains queued before process termination',
    );
  } else {
    const task = taskFromRow(
      await db.get('SELECT * FROM tasks WHERE id = ?', [
        command.action.data.id,
      ]),
    );
    check(
      task.title === 'Before native schema upgrade' && task.assignee === null,
      'Upgraded task projection is incorrect',
    );
    const recovery = recoveryFromRow(oldRecovery);
    check(
      recovery.snapshot === null && recovery.retryOperationId === null,
      'Legacy recovery new columns did not default safely',
    );
    for (const table of [
      'task_derived_occurrences',
      'task_occurrence_aliases',
      'task_sync_profile',
    ]) {
      check(
        (await db.getAll(`SELECT id FROM ${table}`)).length === 0,
        `New table ${table} is not available`,
      );
    }
    await saveTaskAction(db, userId, {
      kind: 'update',
      taskId: task.id,
      data: { title: 'Newer edit after native upgrade', position: 35.5 },
    });
    await sender.uploadData(db);
    const updated = taskFromRow(
      await db.get('SELECT * FROM tasks WHERE id = ?', [task.id]),
    );
    check(
      updated.title === 'Newer edit after native upgrade' &&
        updated.position === 35.5,
      'Acknowledgment overwrote the newer edit or fractional position',
    );
    check(
      await db.getNextCrudTransaction(),
      'Replaying the old command also dropped the newer edit',
    );
    await sender.uploadData(db);
    check(
      (await db.getNextCrudTransaction()) === null,
      'Replayed queue did not drain',
    );
    check(
      (await db.getAll('SELECT id FROM task_sync_recoveries')).length === 1,
      'Acknowledgment erased an unrelated legacy recovery',
    );
    checks.push(
      'schema upgrade preserves exact upload identity after lost acknowledgment and restart',
      'legacy recovery defaults and added local tables survive upgrade',
      'old receipt replay preserves newer task edit and fractional position',
      'upgraded queue drains without deleting legacy recovery',
    );
  }
  return {
    phase: config.phase,
    restored: !preparing,
    markerId: command.action.data.id as string,
    operationId: command.operationId as string,
    checks,
  };
}
