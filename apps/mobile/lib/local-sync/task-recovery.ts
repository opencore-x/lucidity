import type { AbstractPowerSyncDatabase, Transaction } from '@powersync/common';
import {
  TaskSyncCommandSchema,
  type TaskSyncAction,
  type TaskSyncCommand,
  type Task,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { saveTaskAction } from './task-store';
import {
  assertProjectWrite,
  assertTaskWrite,
  getLocalTask,
  writeRow,
} from './task-persistence';
import { taskColumns, projectColumns, milestoneColumns } from './task-schema';
import { valuesFromRow } from './task-rows';
import type { LocalQuery } from './task-queries';

export type TaskRecovery = {
  id: string;
  command: TaskSyncCommand;
  reason: string;
  status: number;
  createdAt: Date;
  snapshot: Record<string, unknown> | null;
  retryOperationId: string | null;
};
export function recoveryQuery(): LocalQuery {
  return {
    sql: 'SELECT * FROM task_sync_recoveries ORDER BY created_at, id',
    parameters: [],
  };
}
export function recoveryFromRow(row: Record<string, unknown>): TaskRecovery {
  return {
    id: String(row.id),
    command: TaskSyncCommandSchema.parse(JSON.parse(String(row.command))),
    reason: String(row.reason),
    status: Number(row.status),
    createdAt: new Date(String(row.created_at)),
    snapshot: row.snapshot ? JSON.parse(String(row.snapshot)) : null,
    retryOperationId: row.retry_operation_id
      ? String(row.retry_operation_id)
      : null,
  };
}
export function commandTarget(
  action: TaskSyncAction,
): { table: 'tasks' | 'projects' | 'milestones'; id: string } | null {
  switch (action.kind) {
    case 'create':
      return { table: 'tasks', id: action.data.id };
    case 'create_project':
      return { table: 'projects', id: action.data.id };
    case 'create_milestone':
      return { table: 'milestones', id: action.data.id };
    case 'reorder':
      return null;
    default:
      return { table: 'tasks', id: action.taskId };
  }
}

export async function archiveTaskRejection(
  database: AbstractPowerSyncDatabase,
  command: TaskSyncCommand,
  reason: string,
  status: number,
) {
  const target = commandTarget(command.action);
  const row = target
    ? await database.getOptional<Record<string, unknown>>(
        `SELECT * FROM ${target.table} WHERE id = ?`,
        [target.id],
      )
    : null;
  const previous = await database.getOptional<{
    id: string;
    snapshot: string | null;
  }>(
    `SELECT id, snapshot FROM task_sync_recoveries
      WHERE retry_operation_id = ? OR json_extract(command, '$.operationId') = ?`,
    [command.operationId, command.operationId],
  );
  // One durable write precedes completion of the SDK transaction. A failed archive leaves its queue intact.
  // A restart in between reuses this archive even after its retry marker was cleared.
  await database.execute(
    `INSERT OR REPLACE INTO task_sync_recoveries(id, command, snapshot, retry_operation_id, reason, status, created_at)
    VALUES (?, ?, ?, NULL, ?, ?, ?)`,
    [
      previous?.id ?? command.operationId,
      JSON.stringify(command),
      row ? JSON.stringify(row) : (previous?.snapshot ?? null),
      reason,
      status,
      new Date().toISOString(),
    ],
  );
}

async function requireRecovery(tx: Transaction, id: string) {
  const row = await tx.getOptional<Record<string, unknown>>(
    'SELECT * FROM task_sync_recoveries WHERE id = ?',
    [id],
  );
  if (!row) throw new Error('This recovery is no longer available.');
  return recoveryFromRow(row);
}

/** Retrying retains current content; a retried deletion gets a new batch for its new operation ID. */
export async function retryRecovery(
  database: AbstractPowerSyncDatabase,
  userId: string,
  id: string,
): Promise<{ operationId: string }> {
  return database.writeTransaction(async (tx) => {
    const recovery = await requireRecovery(tx, id);
    if (recovery.retryOperationId)
      throw new Error('This recovery is already waiting to retry.');
    const action = recovery.command.action;
    let targets =
      action.kind === 'reorder'
        ? action.taskIds.map((taskId) => ({
            table: 'tasks' as const,
            id: taskId,
          }))
        : [commandTarget(action)!];
    if (action.kind === 'trash') {
      const current = await getLocalTask(tx, action.taskId);
      if (
        current.deletedAt &&
        current.deletionBatchId !== recovery.command.operationId
      )
        throw new Error(
          'This task was deleted again. Review its current Trash entry before retrying.',
        );
      const subtree = await tx.getAll<{ id: string }>(
        `WITH RECURSIVE subtree AS (
        SELECT id FROM tasks WHERE id = ? UNION
        SELECT t.id FROM tasks t JOIN subtree s ON t.parent_task_id = s.id
        WHERE t.deleted_at IS NULL OR t.deletion_batch_id = ?
      ) SELECT id FROM subtree`,
        [action.taskId, recovery.command.operationId],
      );
      targets = subtree.map(({ id: taskId }) => ({
        table: 'tasks',
        id: taskId,
      }));
    }

    // Read the SDK's queue under the same write lock. Never remove, rewrite, or reorder its entries.
    const pending = await tx.getAll<{ data: string }>(
      'SELECT data FROM ps_crud',
    );
    for (const { data } of pending) {
      const change = JSON.parse(data) as { type: string; id: string };
      if (
        targets.some(
          (target) => target.table === change.type && target.id === change.id,
        )
      )
        throw new Error(
          'Newer edits are waiting to sync. Let them finish before retrying this recovery.',
        );
    }
    const operationId = uuidv7();
    const metadata = JSON.stringify({ ...recovery.command, operationId });
    for (const target of targets) {
      let row = await tx.getOptional<Record<string, unknown>>(
        `SELECT * FROM ${target.table} WHERE id = ?`,
        [target.id],
      );
      if (!row) {
        if (
          !['create', 'create_project', 'create_milestone'].includes(
            action.kind,
          ) ||
          !recovery.snapshot
        )
          throw new Error(
            'This item is no longer on the device. Copy the saved content to Inbox or export it.',
          );
        row = recovery.snapshot;
        const values = valuesFromRow(row);
        if (target.table !== 'projects')
          await assertProjectWrite(
            tx,
            typeof row.project_id === 'string' ? row.project_id : null,
          );
        const columns =
          target.table === 'tasks'
            ? taskColumns
            : target.table === 'projects'
              ? projectColumns
              : milestoneColumns;
        await writeRow(tx, target.table, columns, values, metadata, true);
      } else {
        if (target.table === 'tasks')
          await assertTaskWrite(tx, await getLocalTask(tx, target.id), userId);
        if (target.table === 'milestones')
          await assertProjectWrite(tx, String(row.project_id));
        if (action.kind === 'trash')
          await tx.execute(
            'UPDATE tasks SET deleted_at = ?, deleted_by = ?, deletion_batch_id = ?, active_timer_started_at = NULL, _metadata = ? WHERE id = ?',
            [
              new Date().toISOString(),
              userId,
              operationId,
              metadata,
              target.id,
            ],
          );
        else
          await tx.execute(
            `UPDATE ${target.table} SET _metadata = ? WHERE id = ?`,
            [metadata, target.id],
          );
      }
    }
    await tx.execute(
      'UPDATE task_sync_recoveries SET retry_operation_id = ? WHERE id = ?',
      [operationId, id],
    );
    return { operationId };
  });
}

export async function copyRecoveryToInbox(
  database: AbstractPowerSyncDatabase,
  userId: string,
  id: string,
): Promise<{ task: Task; operationId: string }> {
  const row = await database.getOptional<Record<string, unknown>>(
    'SELECT * FROM task_sync_recoveries WHERE id = ?',
    [id],
  );
  if (!row) throw new Error('This recovery is no longer available.');
  const recovery = recoveryFromRow(row);
  const action = recovery.command.action;
  const snapshot = recovery.snapshot ? valuesFromRow(recovery.snapshot) : {};
  const data =
    action.kind === 'create' ||
    action.kind === 'update' ||
    action.kind === 'create_project' ||
    action.kind === 'create_milestone'
      ? action.data
      : {};
  const content = { ...data, ...snapshot } as {
    title?: string;
    name?: string;
    description?: string | null;
    priority?: number;
  };
  return saveTaskAction(database, userId, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: content.title || content.name || 'Recovered task',
      description: content.description ?? undefined,
      priority: content.priority ?? 500,
      status: 'pending',
      projectId: null,
      milestoneId: null,
    },
  });
}
export async function discardRecovery(
  database: AbstractPowerSyncDatabase,
  id: string,
): Promise<void> {
  await database.writeTransaction(async (tx) => {
    const recovery = await requireRecovery(tx, id);
    if (recovery.retryOperationId)
      throw new Error('This recovery has a retry waiting to sync.');
    await tx.execute('DELETE FROM task_sync_recoveries WHERE id = ?', [id]);
  });
}
export function exportRecovery(recovery: TaskRecovery): string {
  return JSON.stringify(
    { format: 'lucidity-task-recovery', version: 1, ...recovery },
    null,
    2,
  );
}
