import { uuidv7 } from 'uuidv7';
import type { AbstractPowerSyncDatabase } from '@powersync/common';
import {
  saveMilestoneAction,
  saveProjectAction,
  saveTaskAction,
  saveTaskReorder,
} from '../../../../apps/mobile/lib/local-sync/task-store';
import { taskConnector } from '../../../../apps/mobile/lib/local-sync/task-connector';
import {
  milestoneProgressQuery,
  milestonesQuery,
  projectsQuery,
  taskListQuery,
  taskSearchQuery,
  taskTrashQuery,
} from '../../../../apps/mobile/lib/local-sync/task-queries';
import { taskFromRow } from '../../../../apps/mobile/lib/local-sync/task-rows';
import { recurrenceToday } from '../../../../apps/mobile/lib/local-sync/task-recurrence';
import {
  copyRecoveryToInbox,
  discardRecovery,
  exportRecovery,
  recoveryFromRow,
  retryRecovery,
} from '../../../../apps/mobile/lib/local-sync/task-recovery';

const user = '01900000-0000-7000-8000-0000000000a1';
const otherUser = '01900000-0000-7000-8000-0000000000b1';
type Database = AbstractPowerSyncDatabase;
type State = {
  projectId: string;
  milestoneId: string;
  taskId: string;
  childId: string;
  repeatingId: string;
  occurrenceId: string;
  pending: string[];
  rejectedId?: string;
};

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const same = (left: unknown, right: unknown, message: string) =>
  check(JSON.stringify(left) === JSON.stringify(right), message);
const query = (db: Database, value: { sql: string; parameters: unknown[] }) =>
  db.getAll<Record<string, unknown>>(value.sql, value.parameters);
async function pending(db: Database) {
  return (
    (await db.getCrudBatch(10_000))?.crud.map(
      (row) => JSON.parse(row.metadata!).operationId as string,
    ) ?? []
  );
}
async function state(db: Database) {
  return JSON.parse(
    (
      await db.get<{ data: string }>(
        'SELECT data FROM task_sync_profile WHERE id = ?',
        ['native-acceptance'],
      )
    ).data,
  ) as State;
}
const saveState = (db: Database, value: State) =>
  db.execute('INSERT OR REPLACE INTO task_sync_profile(id,data) VALUES (?,?)', [
    'native-acceptance',
    JSON.stringify(value),
  ]);
const task = async (db: Database, id: string) =>
  taskFromRow(await db.get('SELECT * FROM tasks WHERE id = ?', [id]));
async function rejected(action: () => Promise<unknown>, message: string) {
  let failed = false;
  try {
    await action();
  } catch {
    failed = true;
  }
  check(failed, message);
}
async function until(predicate: () => boolean) {
  for (let count = 0; count < 200 && !predicate(); count++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  check(predicate(), 'SQLite observer did not see the committed task');
}
async function create(db: Database, title: string, userId = user) {
  return saveTaskAction(db, userId, {
    kind: 'create',
    data: { id: uuidv7(), title, status: 'pending', priority: 500 },
  });
}

export async function runAcceptance(
  db: Database,
  openOther: () => Promise<Database>,
  config: { phase: string; endpoint: string },
) {
  const checks: string[] = [];
  if (config.phase === 'offline-create') {
    check(
      (await query(db, taskListQuery())).length === 0,
      'First install already contains tasks',
    );
    const project = (
      await saveProjectAction(db, user, {
        kind: 'create_project',
        data: {
          id: uuidv7(),
          name: 'Offline project',
          isArchived: false,
          aiReviewDepth: 'light',
        },
      })
    ).project;
    const milestone = (
      await saveMilestoneAction(db, user, {
        kind: 'create_milestone',
        data: {
          id: uuidv7(),
          projectId: project.id,
          name: 'Offline milestone',
        },
      })
    ).milestone;
    const parentId = uuidv7();
    let observed = false;
    const watching = new AbortController();
    db.watch(
      'SELECT id FROM tasks WHERE id = ?',
      [parentId],
      {
        onResult: (result) => {
          if (result.array.some((row) => row.id === parentId)) observed = true;
        },
      },
      { signal: watching.signal },
    );
    const parent = (
      await saveTaskAction(db, user, {
        kind: 'create',
        data: {
          id: parentId,
          title: 'Saved in airplane mode',
          projectId: project.id,
          milestoneId: milestone.id,
          status: 'pending',
          priority: 500,
        },
      })
    ).task;
    await until(() => observed);
    watching.abort();
    const child = (
      await saveTaskAction(db, user, {
        kind: 'create',
        data: {
          id: uuidv7(),
          title: 'Offline subtask',
          parentTaskId: parent.id,
          status: 'pending',
          priority: 500,
        },
      })
    ).task;
    same(child.projectId, project.id, 'Subtask did not inherit its project');
    const dueDate = new Date('2030-01-02T12:00:00.000Z');
    await saveTaskAction(db, user, {
      kind: 'update',
      taskId: parent.id,
      data: { title: 'Edited without network', dueDate },
    });
    same(
      (await task(db, child.id)).dueDate?.toISOString(),
      dueDate.toISOString(),
      'Due date did not reach the child',
    );
    await saveTaskAction(db, user, {
      kind: 'complete',
      taskId: parent.id,
      state: 'completed',
    });
    same(
      (await query(db, milestoneProgressQuery(milestone.id)))[0].completed,
      1,
      'Milestone count did not reflect completion',
    );
    await saveTaskAction(db, user, {
      kind: 'complete',
      taskId: parent.id,
      state: 'pending',
    });
    const trashed = await saveTaskAction(db, user, {
      kind: 'trash',
      taskId: parent.id,
    });
    same(
      (await query(db, taskListQuery())).length,
      0,
      'Trash left a child in the task list',
    );
    same(
      (await query(db, taskTrashQuery())).length,
      2,
      'Trash did not include the task tree',
    );
    await saveTaskAction(db, user, {
      kind: 'restore',
      taskId: parent.id,
      deletionBatchId: trashed.operationId,
    });
    same(
      (await query(db, taskListQuery())).length,
      2,
      'Undo did not restore the task tree',
    );
    await saveTaskReorder(db, user, [child.id, parent.id]);
    same(
      (await task(db, child.id)).position,
      0,
      'Offline reorder was not saved',
    );
    same(
      (await query(db, taskSearchQuery('Edited without network'))).length,
      1,
      'Local task search missed the edit',
    );
    const repeating = (
      await saveTaskAction(db, user, {
        kind: 'create',
        data: {
          id: uuidv7(),
          title: 'Native repeating task',
          status: 'pending',
          priority: 500,
          recurringFrequency: 'daily',
          recurrenceTimeZone: 'UTC',
          dueDate: new Date(`${recurrenceToday('UTC')}T00:00:00Z`),
        },
      })
    ).task;
    check(
      repeating.currentOccurrenceId,
      'Repeating task has no offline occurrence',
    );
    await saveTaskAction(db, user, {
      kind: 'complete',
      taskId: repeating.id,
      state: 'completed',
      occurrenceId: repeating.currentOccurrenceId,
    });
    await saveState(db, {
      projectId: project.id,
      milestoneId: milestone.id,
      taskId: parent.id,
      childId: child.id,
      repeatingId: repeating.id,
      occurrenceId: repeating.currentOccurrenceId,
      pending: await pending(db),
    });
    checks.push(
      'local project and milestone creation',
      'reactive SQLite task observation',
      'offline task and subtask creation',
      'edit and descendant due date',
      'completion and Undo',
      'Trash tree and Undo',
      'local search and reorder',
      'offline recurring occurrence completion',
    );
  } else if (config.phase === 'offline-restart') {
    const saved = await state(db);
    same(
      await pending(db),
      saved.pending,
      'Pending operation identity changed after process termination',
    );
    same(
      (await task(db, saved.taskId)).title,
      'Edited without network',
      'Task edit was lost after restart',
    );
    same(
      (await query(db, projectsQuery()))[0].id,
      saved.projectId,
      'Project was lost after restart',
    );
    same(
      (await query(db, milestonesQuery(saved.projectId)))[0].id,
      saved.milestoneId,
      'Milestone was lost after restart',
    );
    same(
      (await task(db, saved.childId)).parentTaskId,
      saved.taskId,
      'Subtask identity was lost after restart',
    );
    same(
      (
        await db.get<{ state: string }>(
          'SELECT state FROM task_occurrences WHERE id = ?',
          [saved.occurrenceId],
        )
      ).state,
      'completed',
      'Captured completion was lost after restart',
    );
    const reopened = await saveTaskAction(db, user, {
      kind: 'complete',
      taskId: saved.repeatingId,
      state: 'pending',
      occurrenceId: saved.occurrenceId,
    });
    same(
      reopened.task.currentOccurrenceId,
      saved.occurrenceId,
      'Undo reopened another occurrence',
    );
    const other = await openOther();
    try {
      same(
        (await query(other, taskListQuery())).length,
        0,
        'Another account saw the previous account tasks',
      );
      same(
        await pending(other),
        [],
        'Another account inherited the previous upload queue',
      );
      await create(other, 'Other account private task', otherUser);
      same(
        (await query(db, taskListQuery())).length,
        3,
        'Another account wrote into the original database',
      );
    } finally {
      await other.close();
    }
    checks.push(
      'cold-start task/project/milestone reads',
      'durable upload identities',
      'captured recurring Undo after restart',
      'account database isolation',
    );
  } else if (config.phase === 'reconnect') {
    const saved = await state(db);
    let mode = 'normal';
    let active = true;
    const sender = taskConnector({
      credentials: async () => null,
      assertActive: () => {
        check(active, 'Account session changed');
      },
      signal: new AbortController().signal,
      fetch: async (path, options) => {
        const headers = new Headers(options.headers);
        headers.set('X-Native-Fixture', mode);
        const response = await fetch(config.endpoint + path, {
          ...options,
          headers,
        });
        if (mode === 'account-switch') active = false;
        return response;
      },
    });
    const queued = await pending(db);
    mode = 'expired';
    await rejected(
      () => sender.uploadData(db),
      'Expired authentication dropped the queue',
    );
    same(await pending(db), queued, 'Expired authentication changed the queue');
    mode = 'lost-response';
    await rejected(
      () => sender.uploadData(db),
      'Lost server response did not fail transport',
    );
    same(
      await pending(db),
      queued,
      'Lost server response dropped the operation',
    );
    await saveTaskAction(db, user, {
      kind: 'update',
      taskId: saved.taskId,
      data: { title: 'Newer local edit survives replay' },
    });
    mode = 'normal';
    while (await db.getNextCrudTransaction()) await sender.uploadData(db);
    same(
      (await task(db, saved.taskId)).title,
      'Newer local edit survives replay',
      'Acknowledgment overwrote a newer edit',
    );
    const revoked = await create(db, 'Recover this rejected task');
    saved.rejectedId = revoked.operationId;
    mode = 'rejected';
    await sender.uploadData(db);
    const recovery = await db.get<{ command: string }>(
      'SELECT command FROM task_sync_recoveries WHERE id = ?',
      [revoked.operationId],
    );
    same(
      JSON.parse(recovery.command).action.data.title,
      'Recover this rejected task',
      'Rejection lost the recoverable intent',
    );
    await create(db, 'Upload after a rejected task');
    mode = 'normal';
    await sender.uploadData(db);
    await create(db, 'Keep queued across sign out');
    const beforeSwitch = await pending(db);
    mode = 'account-switch';
    await rejected(
      () => sender.uploadData(db),
      'Old account acknowledged an in-flight upload after sign out',
    );
    same(
      await pending(db),
      beforeSwitch,
      'Account switch lost the queued operation',
    );
    await rejected(
      () => sender.uploadData(db),
      'Closed session sent more work',
    );
    active = true;
    mode = 'normal';
    await sender.uploadData(db);
    saved.pending = await pending(db);
    same(saved.pending, [], 'Reconnect left operations queued');
    await saveState(db, saved);
    checks.push(
      'HTTP reconnect and upload drain',
      'expired authentication retains queue',
      'lost response retries the same operation',
      'newer local edit survives replay',
      'permanent rejection keeps recoverable intent',
      'independent upload continues after rejection',
      'account switch prevents late acknowledgment',
    );
  } else if (config.phase === 'recovery-restart') {
    const saved = await state(db);
    check(saved.rejectedId, 'Recovery fixture is missing');
    const recovery = recoveryFromRow(
      await db.get('SELECT * FROM task_sync_recoveries WHERE id = ?', [
        saved.rejectedId,
      ]),
    );
    same(
      JSON.parse(exportRecovery(recovery)).snapshot.title,
      'Recover this rejected task',
      'Recovery export did not preserve the task snapshot',
    );
    same(await pending(db), [], 'Previously acknowledged uploads reappeared');
    const retry = await retryRecovery(db, user, saved.rejectedId);
    check(
      retry.operationId !== saved.rejectedId,
      'Explicit recovery retry reused a rejected receipt',
    );
    await rejected(
      () => discardRecovery(db, saved.rejectedId!),
      'Discard removed a recovery while its retry was queued',
    );
    const rejectedSender = taskConnector({
      credentials: async () => null,
      assertActive: () => {},
      signal: new AbortController().signal,
      fetch: (path, options) => {
        const headers = new Headers(options.headers);
        headers.set('X-Native-Fixture', 'rejected');
        return fetch(config.endpoint + path, { ...options, headers });
      },
    });
    await rejectedSender.uploadData(db);
    const copied = await copyRecoveryToInbox(db, user, saved.rejectedId);
    same(copied.task.projectId, null, 'Recovery copy is not in Inbox');
    same(
      copied.task.title,
      'Recover this rejected task',
      'Recovery copy lost the title',
    );
    await discardRecovery(db, saved.rejectedId);
    same(
      await db.getOptional('SELECT id FROM task_sync_recoveries WHERE id = ?', [
        saved.rejectedId,
      ]),
      null,
      'Recovery discard did not persist',
    );
    check(
      (await pending(db)).includes(copied.operationId),
      'Discard also removed the new Inbox task upload',
    );
    const other = await openOther();
    try {
      same(
        (await query(other, taskListQuery()))[0].title,
        'Other account private task',
        'Other account state did not persist',
      );
    } finally {
      await other.close();
    }
    checks.push(
      'durable recovery export after process termination',
      'acknowledged queue remains empty',
      'recovery retry has a fresh operation ID',
      'pending retry cannot be discarded',
      'rejected retry remains recoverable',
      'recovery copy to Inbox and discard',
      'account isolation survives restart',
    );
  } else throw new Error('Unknown native acceptance phase: ' + config.phase);
  return {
    phase: config.phase,
    restored: config.phase !== 'offline-create',
    markerId: (await state(db)).taskId,
    checks,
  };
}
