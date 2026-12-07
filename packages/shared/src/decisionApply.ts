import type { DecisionChange } from './decisions.js';

/**
 * What Apply and Undo do to one task. Every client uses these, so a decision
 * means the same thing wherever it is applied.
 */
export interface DecisionTaskApi {
  get(taskId: string): Promise<{ status: string; recurringFrequency?: string | null }>;
  complete(taskId: string, state: 'pending' | 'completed'): Promise<unknown>;
  /** Put a reopened task back to a status other than pending. */
  setStatus(taskId: string, status: DecisionRestoreStatus): Promise<unknown>;
  comments(taskId: string): Promise<{ content: string }[]>;
  addComment(taskId: string, content: string): Promise<unknown>;
}

const RESTORABLE = ['in_progress', 'blocked', 'deferred'] as const;
export type DecisionRestoreStatus = (typeof RESTORABLE)[number];
const never = () => false;

/**
 * Complete one marked task. `before` is the status Undo returns it to, or null
 * when it was already completed. Returns undefined if `stopped` interrupted it.
 */
export async function applyDecisionChange(
  change: DecisionChange,
  api: DecisionTaskApi,
  stopped: () => boolean = never
): Promise<{ before: string | null } | undefined> {
  const task = await api.get(change.taskId);
  if (stopped()) return;
  if (task.recurringFrequency) throw new Error('This task repeats. Complete the right occurrence in Tasks.');
  if (change.comment) {
    // The reason goes on first, so a task is never closed without it. Looking for
    // it keeps a retry, or the same cards applied on another device, to one copy.
    const existing = await api.comments(change.taskId);
    if (stopped()) return;
    if (!existing.some(comment => comment.content.trim() === change.comment)) await api.addComment(change.taskId, change.comment);
    if (stopped()) return;
  }
  if (task.status === 'completed') return { before: null };
  await api.complete(change.taskId, 'completed');
  return { before: task.status };
}

/** Reopen a task Apply completed. A task changed since then is left as it is. */
export async function revertDecisionChange(
  taskId: string,
  before: string | undefined,
  api: DecisionTaskApi,
  stopped: () => boolean = never
): Promise<boolean> {
  const task = await api.get(taskId);
  if (stopped()) return false;
  if (task.recurringFrequency) throw new Error('This task now repeats. Reopen it in Tasks.');
  if (task.status !== 'completed') return true;
  await api.complete(taskId, 'pending');
  const status = RESTORABLE.find(candidate => candidate === before);
  if (status) {
    try { await api.setStatus(taskId, status); }
    catch { throw new Error(`Reopened, but it is now pending instead of ${status.replace('_', ' ')}.`); }
  }
  return true;
}
