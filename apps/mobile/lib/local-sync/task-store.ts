import type { AbstractPowerSyncDatabase, Transaction } from '@powersync/common';
import {
  TaskSchema,
  TaskSyncActionSchema,
  type Task,
  type TaskSyncAction,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { taskFromRow } from './task-rows';
import { taskQuery } from './task-queries';
import {
  prepareLocalRecurrence,
  captureLocalOccurrence,
  updateLocalOccurrence,
  maintainLocalOccurrences,
} from './task-recurrence';
import {
  assertParent,
  assertProjectWrite,
  assertTaskWrite,
  getLocalTask,
  liveSubtree,
  transferTask,
  writeTask,
} from './task-persistence';

export { taskFromRow } from './task-rows';
export {
  saveProjectAction,
  saveMilestoneAction,
  saveTaskReorder,
} from './task-context-store';
export type LocalTaskAction = Exclude<
  TaskSyncAction,
  { kind: 'create_project' | 'create_milestone' | 'reorder' }
>;

function createdTask(
  action: Extract<TaskSyncAction, { kind: 'create' }>,
  userId: string,
  now: Date,
): Task {
  return TaskSchema.parse({
    ...action.data,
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
    completedAt:
      action.data.status === 'completed'
        ? (action.data.completedAt ?? now)
        : null,
    recurringFrequency: action.data.recurringFrequency ?? null,
    recurrenceVersion: 0,
    recurrenceTimeZone: action.data.recurrenceTimeZone ?? 'UTC',
    currentOccurrenceId: null,
    reviewedAt: null,
    activeTimerStartedAt: null,
    totalElapsedSeconds: 0,
    createdAt: now,
    updatedAt: now,
  });
}

async function restoreTree(
  tx: Transaction,
  current: Task,
  action: Extract<TaskSyncAction, { kind: 'restore' }>,
  metadata: string,
  userId: string,
  now: Date,
) {
  if (!current.deletedAt || current.deletionBatchId !== action.deletionBatchId)
    throw new Error('This task’s deletion has changed.');
  if (current.deletedAt.getTime() <= now.getTime() - 30 * 86_400_000)
    throw new Error('The 30-day restore window has expired.');
  if (current.parentTaskId) {
    const parent = await getLocalTask(tx, current.parentTaskId);
    if (parent.deletedAt) throw new Error('Restore the parent task first.');
  }
  const rows = await tx.getAll<Record<string, unknown>>(
    `WITH RECURSIVE subtree AS (
    SELECT id FROM tasks WHERE id = ? UNION
    SELECT t.id FROM tasks t JOIN subtree s ON t.parent_task_id = s.id WHERE t.deletion_batch_id = ?
  ) SELECT tasks.* FROM tasks JOIN subtree ON tasks.id = subtree.id`,
    [current.id, action.deletionBatchId],
  );
  for (const row of rows) {
    const task = taskFromRow(row);
    await assertTaskWrite(tx, task, userId);
    let parentTaskId = task.parentTaskId;
    if (parentTaskId) {
      const parent = await getLocalTask(tx, parentTaskId);
      if (parent.projectId !== task.projectId) parentTaskId = null;
    }
    await writeTask(
      tx,
      {
        ...task,
        parentTaskId,
        deletedAt: null,
        deletedBy: null,
        deletionBatchId: null,
        updatedAt: now,
      },
      metadata,
    );
  }
}

/** Local commit is the save. PowerSync records the command metadata in the same transaction. */
export async function saveTaskAction(
  database: AbstractPowerSyncDatabase,
  userId: string,
  requested: LocalTaskAction,
): Promise<{ task: Task; operationId: string }> {
  const action = TaskSyncActionSchema.parse(requested);
  if (
    action.kind === 'create_project' ||
    action.kind === 'create_milestone' ||
    action.kind === 'reorder'
  )
    throw new Error('Expected a task command.');
  const operationId = uuidv7();
  const now = new Date();
  return database.writeTransaction(async (tx) => {
    const id = action.kind === 'create' ? action.data.id : action.taskId;
    let metadata = JSON.stringify({ version: 1, operationId, action });
    if (action.kind === 'create') {
      if (await tx.getOptional('SELECT id FROM tasks WHERE id = ?', [id]))
        throw new Error('This task already exists on the device.');
      if (action.data.parentTaskId && action.data.projectId === undefined) {
        action.data.projectId = (
          await getLocalTask(tx, action.data.parentTaskId)
        ).projectId;
        metadata = JSON.stringify({ version: 1, operationId, action });
      }
      let task = createdTask(action, userId, now);
      await assertTaskWrite(tx, task, userId);
      await assertParent(tx, id, task.parentTaskId, task.projectId, userId);
      if (task.recurringFrequency && !task.dueDate)
        throw new Error('A repeating task needs a due date.');
      task = await prepareLocalRecurrence(null, task, tx, metadata, now);
      await writeTask(tx, task, metadata, true);
    } else {
      let current = await getLocalTask(tx, id);
      await assertTaskWrite(tx, current, userId);
      if (current.deletedAt && action.kind !== 'restore')
        throw new Error('Restore this task before editing it.');
      switch (action.kind) {
        case 'update': {
          if (current.recurringFrequency)
            current = await maintainLocalOccurrences(
              tx,
              current,
              metadata,
              now,
            );
          if (
            current.recurringFrequency &&
            action.data.status !== undefined &&
            action.data.recurringFrequency !== null &&
            (action.data.status === 'completed' ||
              current.status === 'completed')
          )
            throw new Error(
              'Choose the occurrence to complete this repeating task.',
            );
          let next = TaskSchema.parse({
            ...current,
            ...action.data,
            updatedAt: now,
          });
          if (
            action.data.assigneeId !== undefined &&
            action.data.assigneeId !== current.assigneeId
          )
            next.assignee = null;
          if (action.data.dueDate !== undefined) {
            next.dueDatePrecision = null;
            next.dueTimeZone = null;
          }
          if (action.data.dueDate === null) {
            next.recurringFrequency = null;
            next.recurringReminder = null;
            next.currentOccurrenceId = null;
          }
          if (next.recurringFrequency && !next.dueDate)
            throw new Error('A repeating task needs a due date.');
          if (next.recurringReminder && !next.recurringFrequency)
            throw new Error('A repeating reminder needs a repeating task.');
          if (action.data.parentTaskId)
            await assertParent(
              tx,
              id,
              action.data.parentTaskId,
              next.projectId,
              userId,
            );
          const subtree = await liveSubtree(tx, id);
          if (next.projectId !== current.projectId) {
            await assertProjectWrite(tx, next.projectId);
            for (const child of subtree)
              await assertTaskWrite(tx, child, userId);
            next = await transferTask(tx, current, next);
          }
          next = await prepareLocalRecurrence(current, next, tx, metadata, now);
          await writeTask(tx, next, metadata);
          const moved = new Set([id]);
          // Children are traversed repeatedly so parent links stay intact regardless of row order.
          for (let pass = 0; pass < subtree.length; pass++) {
            let changed = false;
            for (const child of subtree) {
              if (
                moved.has(child.id) ||
                !child.parentTaskId ||
                !moved.has(child.parentTaskId) ||
                child.projectId !== current.projectId
              )
                continue;
              moved.add(child.id);
              changed = true;
              if (
                next.projectId !== current.projectId &&
                child.projectId === current.projectId
              ) {
                await writeTask(
                  tx,
                  await transferTask(tx, child, {
                    ...child,
                    projectId: next.projectId,
                    milestoneId: null,
                    assigneeId: null,
                    updatedAt: now,
                  }),
                  metadata,
                );
              }
            }
            if (!changed) break;
          }
          if (
            action.data.dueDate !== undefined &&
            !current.recurringFrequency &&
            !action.data.recurringFrequency
          ) {
            for (const original of subtree) {
              if (original.id === id) continue;
              await assertTaskWrite(tx, original, userId);
              const child = await getLocalTask(tx, original.id);
              await writeTask(
                tx,
                await prepareLocalRecurrence(
                  child,
                  { ...child, dueDate: next.dueDate, updatedAt: now },
                  tx,
                  metadata,
                  now,
                ),
                metadata,
              );
            }
          }
          break;
        }
        case 'complete':
          if (current.recurringFrequency || action.occurrenceId) {
            if (!action.occurrenceId) {
              const query = taskQuery(id);
              const visible = taskFromRow(
                await tx.get<Record<string, unknown>>(
                  query.sql,
                  query.parameters,
                ),
              );
              action.occurrenceId = visible.currentOccurrenceId ?? undefined;
            }
            const occurrence = await captureLocalOccurrence(tx, id, action);
            metadata = JSON.stringify({ version: 1, operationId, action });
            await updateLocalOccurrence(
              tx,
              current,
              occurrence,
              { state: action.state },
              metadata,
              now,
            );
          } else
            await writeTask(
              tx,
              {
                ...current,
                status: action.state,
                completedAt:
                  action.state === 'completed'
                    ? (current.completedAt ?? now)
                    : null,
                updatedAt: now,
              },
              metadata,
            );
          break;
        case 'occurrence': {
          const occurrence = await captureLocalOccurrence(tx, id, action);
          metadata = JSON.stringify({ version: 1, operationId, action });
          await updateLocalOccurrence(
            tx,
            current,
            occurrence,
            action.data,
            metadata,
            now,
          );
          break;
        }
        case 'trash':
          for (const child of await liveSubtree(tx, id)) {
            await assertTaskWrite(tx, child, userId);
            await writeTask(
              tx,
              {
                ...child,
                deletedAt: now,
                deletedBy: userId,
                deletionBatchId: operationId,
                activeTimerStartedAt: null,
              },
              metadata,
            );
          }
          break;
        case 'restore':
          await restoreTree(tx, current, action, metadata, userId, now);
          for (const task of await liveSubtree(tx, id)) {
            if (task.recurringFrequency)
              await writeTask(
                tx,
                await maintainLocalOccurrences(tx, task, metadata, now),
                metadata,
              );
          }
          break;
      }
    }
    return { task: await getLocalTask(tx, id), operationId };
  });
}
