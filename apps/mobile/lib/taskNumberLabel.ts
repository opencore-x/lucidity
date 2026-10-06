import { taskIdentifier, type Task } from '@lucidity/shared';

export function taskNumberLabel(
  task: Pick<Task, 'projectId' | 'taskNumber'>,
  projectKey?: string | null,
): string | null {
  if (task.taskNumber != null)
    return taskIdentifier(projectKey, task.taskNumber) ?? `#${task.taskNumber}`;
  return task.projectId ? 'Number after sync' : null;
}
