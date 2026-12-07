import type { DecisionChange } from '@lucidity/shared';

export interface DecisionTaskApi {
  get: (taskId: string) => Promise<{ status: string; recurringFrequency?: string | null }>;
  complete: (taskId: string, state: 'pending' | 'completed') => Promise<unknown>;
  comment: (taskId: string, content: string, id: string) => Promise<unknown>;
}

export interface ApplyResult {
  /** Items whose task is now completed. */
  applied: string[];
  /** Of those, the ones this run completed, which undo may reopen. */
  changed: string[];
  failed: Record<string, string>;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'This change did not save.');

/**
 * Carry out marked choices one at a time, so one failure leaves the rest alone.
 * Safe to run again: a completed task is not completed twice and a comment keeps its id.
 */
export async function applyDecisions(
  changes: DecisionChange[],
  api: DecisionTaskApi,
  commentId: (change: DecisionChange) => string
): Promise<ApplyResult> {
  const result: ApplyResult = { applied: [], changed: [], failed: {} };
  for (const change of changes) {
    try {
      const task = await api.get(change.taskId);
      if (task.recurringFrequency) throw new Error('This task repeats. Complete it from the task itself.');
      // The reason is saved first, so a task is never closed without it.
      if (change.comment) await api.comment(change.taskId, change.comment, commentId(change));
      if (task.status !== 'completed') {
        await api.complete(change.taskId, 'completed');
        result.changed.push(change.key);
      }
      result.applied.push(change.key);
    } catch (error) {
      result.failed[change.key] = messageOf(error);
    }
  }
  return result;
}

/** Reopen what the last apply completed. Returns the keys that could not be reopened. */
export async function undoApplied(changes: { key: string; taskId: string }[], api: Pick<DecisionTaskApi, 'complete'>) {
  const reopened: string[] = [];
  const failed: Record<string, string> = {};
  for (const change of changes) {
    try {
      await api.complete(change.taskId, 'pending');
      reopened.push(change.key);
    } catch (error) {
      failed[change.key] = messageOf(error);
    }
  }
  return { reopened, failed };
}
