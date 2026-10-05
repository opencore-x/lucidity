import type { AbstractPowerSyncDatabase } from '@powersync/common';
import {
  TaskSchema,
  TaskSyncActionSchema,
  type Task,
  type TaskSyncAction,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { taskColumns } from './task-schema';

const jsonFields = new Set([
  'previousIdentifiers',
  'captureContext',
  'recurringReminder',
]);
const dateFields = new Set([
  'dueDate',
  'reminderAt',
  'completedAt',
  'deletedAt',
  'reviewedAt',
  'activeTimerStartedAt',
  'createdAt',
  'updatedAt',
]);
const snake = (name: string) =>
  name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const camel = (name: string) =>
  name.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

export function taskFromRow(row: Record<string, unknown>): Task {
  const values: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(row)) {
    const field = camel(column);
    if (jsonFields.has(field) && typeof value === 'string')
      values[field] = JSON.parse(value);
    else if (dateFields.has(field) && typeof value === 'string') {
      // Postgres timestamp-without-time-zone is UTC in Lucidity, on every device.
      values[field] = /(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(value)
        ? value
        : `${value.replace(' ', 'T')}Z`;
    } else values[field] = value;
  }
  return TaskSchema.parse(values);
}

function columnsFor(values: Record<string, unknown>) {
  return Object.entries(values)
    .filter(
      ([key, value]) =>
        value !== undefined && (key === 'id' || snake(key) in taskColumns),
    )
    .map(
      ([key, value]) =>
        [
          snake(key),
          value instanceof Date
            ? value.toISOString()
            : jsonFields.has(key) && value !== null
              ? JSON.stringify(value)
              : value,
        ] as const,
    );
}

/** Local commit is the save. PowerSync records the command metadata in the same transaction. */
export async function saveTaskAction(
  database: AbstractPowerSyncDatabase,
  userId: string,
  requested: TaskSyncAction,
): Promise<{ task: Task; operationId: string }> {
  const action = TaskSyncActionSchema.parse(requested);
  const operationId = uuidv7();
  const metadata = JSON.stringify({ version: 1, operationId, action });
  const now = new Date();
  return database.writeTransaction(async (tx) => {
    const id = action.kind === 'create' ? action.data.id : action.taskId;
    const row = await tx.getOptional<Record<string, unknown>>(
      'SELECT * FROM tasks WHERE id = ?',
      [id],
    );
    let values: Record<string, unknown>;
    if (action.kind === 'create') {
      if (row) throw new Error('This task already exists on the device.');
      values = {
        ...action.data,
        id,
        userId,
        projectId: action.data.projectId ?? null,
        milestoneId: action.data.milestoneId ?? null,
        parentTaskId: action.data.parentTaskId ?? null,
        assigneeId: action.data.assigneeId ?? null,
        description: action.data.description ?? null,
        position: action.data.position ?? null,
        taskNumber: null,
        previousIdentifiers: [],
        captureRevision: 0,
        dueDate: action.data.dueDate ?? null,
        reminderAt: action.data.reminderAt ?? null,
        completedAt: action.data.status === 'completed' ? now : null,
        recurringFrequency: action.data.recurringFrequency ?? null,
        recurrenceVersion: 0,
        recurrenceTimeZone: action.data.recurrenceTimeZone ?? 'UTC',
        currentOccurrenceId: null,
        reviewedAt: null,
        activeTimerStartedAt: null,
        totalElapsedSeconds: 0,
        createdAt: now,
        updatedAt: now,
      };
    } else {
      if (!row) throw new Error('This task is not saved on the device yet.');
      const current = taskFromRow(row);
      if (current.deletedAt && action.kind !== 'restore')
        throw new Error('Restore this task before editing it.');
      switch (action.kind) {
        case 'update':
          if (
            current.recurringFrequency &&
            action.data.status !== undefined &&
            action.data.recurringFrequency !== null &&
            (action.data.status === 'completed' ||
              current.status === 'completed')
          ) {
            throw new Error(
              'Choose the occurrence to complete this repeating task.',
            );
          }
          values = { ...action.data };
          break;
        case 'complete':
          if (current.recurringFrequency && !action.occurrenceId)
            throw new Error(
              'Sync this task before completing its first occurrence.',
            );
          values =
            !action.occurrenceId ||
            action.occurrenceId === current.currentOccurrenceId
              ? {
                  status: action.state,
                  completedAt: action.state === 'completed' ? now : null,
                }
              : {};
          break;
        case 'occurrence':
          values = {};
          break;
        case 'trash':
          values = {
            deletedAt: now,
            deletedBy: userId,
            deletionBatchId: operationId,
          };
          break;
        case 'restore':
          if (current.deletionBatchId !== action.deletionBatchId)
            throw new Error('This task’s deletion has changed.');
          values = { deletedAt: null, deletedBy: null, deletionBatchId: null };
          break;
      }
    }
    const columns = columnsFor(values);
    if (action.kind === 'create') {
      await tx.execute(
        `INSERT INTO tasks (${columns.map(([name]) => name).join(',')}, _metadata)
        VALUES (${columns.map(() => '?').join(',')}, ?)`,
        [...columns.map(([, value]) => value), metadata],
      );
    } else {
      await tx.execute(
        `UPDATE tasks SET ${[...columns.map(([name]) => `${name} = ?`), '_metadata = ?'].join(',')} WHERE id = ?`,
        [...columns.map(([, value]) => value), metadata, id],
      );
    }
    const saved = await tx.get<Record<string, unknown>>(
      'SELECT * FROM tasks WHERE id = ?',
      [id],
    );
    return { task: taskFromRow(saved), operationId };
  });
}
