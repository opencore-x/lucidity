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
  const action = TaskSyncActionSchema.parse(requested);
  if (action.kind !== 'create_project')
    throw new Error('Expected a project create command.');
  const operationId = uuidv7(),
    now = new Date();
  const project = ProjectSchema.parse({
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
