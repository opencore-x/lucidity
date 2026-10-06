import type { AbstractPowerSyncDatabase } from '@powersync/common';
import {
  ProjectSchema,
  MilestoneSchema,
  TaskSyncActionSchema,
  type TaskSyncAction,
  type Project,
  type Milestone,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { milestoneColumns, projectColumns } from './task-schema';
import {
  assertProjectWrite,
  assertTaskWrite,
  getLocalTask,
  writeRow,
} from './task-persistence';

export async function saveProjectAction(
  database: AbstractPowerSyncDatabase,
  userId: string,
  requested: Extract<TaskSyncAction, { kind: 'create_project' }>,
): Promise<{ project: Project; operationId: string }> {
  return storeProjectAction(database, userId, requested, uuidv7());
}

/** A durable, idempotent handoff; only the task-sync outbox sends this mutation. */
export async function saveCapturedProjectAction(
  database: AbstractPowerSyncDatabase,
  userId: string,
  requested: Extract<TaskSyncAction, { kind: 'create_project' }>,
  assertActive: () => void,
): Promise<{ project: Project; operationId: string }> {
  return storeProjectAction(
    database,
    userId,
    requested,
    requested.data.id,
    assertActive,
  );
}

async function storeProjectAction(
  database: AbstractPowerSyncDatabase,
  userId: string,
  requested: Extract<TaskSyncAction, { kind: 'create_project' }>,
  operationId: string,
  captureGuard?: () => void,
): Promise<{ project: Project; operationId: string }> {
  const action = TaskSyncActionSchema.parse(requested);
  if (action.kind !== 'create_project')
    throw new Error('Expected a project create command.');
  const now = new Date();
  let project = ProjectSchema.parse({
    ...action.data,
    userId,
    organizationId: action.data.organizationId ?? null,
    color: action.data.color ?? null,
    description: action.data.description ?? null,
    key: null,
    previousKeys: [],
    visibility: 'private',
    userAccess: 'owner',
    createdAt: now,
    updatedAt: now,
  });
  await database.writeTransaction(async (tx) => {
    captureGuard?.();
    if (captureGuard) {
      const receipt = await tx.getOptional<{
        command: string;
        project: string;
      }>(
        'SELECT command, project FROM task_sync_project_captures WHERE id = ?',
        [project.id],
      );
      if (receipt) {
        const saved = ProjectSchema.parse(JSON.parse(receipt.project));
        if (
          saved.userId !== userId ||
          receipt.command !== JSON.stringify(action)
        )
          throw new Error(
            'This project was already saved. Open it to make changes.',
          );
        project = saved;
        captureGuard();
        return;
      }
    }
    if (
      await tx.getOptional('SELECT id FROM projects WHERE id = ?', [project.id])
    )
      throw new Error('This project already exists on the device.');
    await writeRow(
      tx,
      'projects',
      projectColumns,
      project,
      JSON.stringify({ version: 1, operationId, action }),
      true,
    );
    if (captureGuard) {
      await tx.execute(
        'INSERT INTO task_sync_project_captures(id, command, project) VALUES (?, ?, ?)',
        [project.id, JSON.stringify(action), JSON.stringify(project)],
      );
      captureGuard();
    }
  });
  return { project, operationId };
}

export async function saveMilestoneAction(
  database: AbstractPowerSyncDatabase,
  userId: string,
  requested: Extract<TaskSyncAction, { kind: 'create_milestone' }>,
): Promise<{ milestone: Milestone; operationId: string }> {
  const action = TaskSyncActionSchema.parse(requested);
  if (action.kind !== 'create_milestone')
    throw new Error('Expected a milestone create command.');
  const operationId = uuidv7(),
    now = new Date();
  const milestone = MilestoneSchema.parse({
    ...action.data,
    userId,
    description: action.data.description ?? null,
    dueDate: action.data.dueDate ?? null,
    createdAt: now,
    updatedAt: now,
  });
  await database.writeTransaction(async (tx) => {
    await assertProjectWrite(tx, milestone.projectId);
    if (
      await tx.getOptional('SELECT id FROM milestones WHERE id = ?', [
        milestone.id,
      ])
    )
      throw new Error('This milestone already exists on the device.');
    await writeRow(
      tx,
      'milestones',
      milestoneColumns,
      milestone,
      JSON.stringify({ version: 1, operationId, action }),
      true,
    );
  });
  return { milestone, operationId };
}

export async function saveTaskReorder(
  database: AbstractPowerSyncDatabase,
  userId: string,
  taskIds: string[],
): Promise<{ updated: number; operationId: string }> {
  const action = TaskSyncActionSchema.parse({ kind: 'reorder', taskIds });
  if (action.kind !== 'reorder')
    throw new Error('Expected a task reorder command.');
  const operationId = uuidv7();
  const metadata = JSON.stringify({ version: 1, operationId, action });
  await database.writeTransaction(async (tx) => {
    for (const [position, id] of action.taskIds.entries()) {
      const task = await getLocalTask(tx, id);
      await assertTaskWrite(tx, task, userId);
      if (task.deletedAt)
        throw new Error('Restore this task before moving it.');
      await tx.execute(
        'UPDATE tasks SET position = ?, _metadata = ? WHERE id = ?',
        [position, metadata, id],
      );
    }
  });
  return { updated: action.taskIds.length, operationId };
}
