import type { FleetPlan, Task, WorkerStatus } from '@lucidity/shared';
import { integrationOrder } from './fleetPlan.js';

/**
 * The dogfood: a fan-out's org chart IS the user's Lucidity backlog. A plan becomes a parent
 * task (the goal) with one subtask per worker — the subtask's id is the workerId, its
 * description is the worker's brief + owned paths, its priority is the merge order. The Fleet
 * board is then just "the goal's subtasks", and worker progress writes back as task status.
 *
 * Everything here is best-effort against the REST API (the same one the phone uses, authed as
 * the user via the daemon's `luc_…` key). The fleet must still run if the task API is down, so
 * status syncs never throw; task creation does surface its error to the caller, which decides.
 */

type Api = { request<T>(endpoint: string, options?: RequestInit): Promise<T> };

type TaskStatus = 'pending' | 'in_progress' | 'completed' | 'blocked' | 'deferred';

// A worker's lane state → the subtask's status. `review` (done, awaiting the user) stays
// in_progress rather than blocked: the work isn't stuck, it's waiting on a human, and the
// Fleet board carries the finer state itself.
const STATUS_MAP: Record<WorkerStatus, TaskStatus> = {
  queued: 'pending',
  working: 'in_progress',
  review: 'in_progress',
  merged: 'completed',
  blocked: 'blocked',
  failed: 'blocked',
};

export function workerStatusToTaskStatus(status: WorkerStatus): TaskStatus {
  return STATUS_MAP[status];
}

function clampPriority(mergeOrder: number): number {
  return Math.min(1000, Math.max(1, Math.round(mergeOrder)));
}

function workerDescription(brief: string, ownedPaths: string[]): string {
  const owned = ownedPaths.length ? `\n\nOwned: ${ownedPaths.join(', ')}` : '';
  return `${brief}${owned}`;
}

/**
 * Create the goal task and one subtask per worker (subtask id = workerId, so it's stable from
 * the plan the user approved). Returns the parent task's id, which the caller stamps back onto
 * the plan. Subtasks are created in merge order so the backlog reads top-to-bottom the way the
 * fleet integrates. Throws if the parent can't be created (no point running a fleet with no
 * home for it); a subtask that fails to create is logged and skipped, not fatal.
 */
export async function createFleetTasks(
  api: Api,
  plan: FleetPlan,
  opts: { projectId?: string | null } = {},
): Promise<{ parentTaskId: string }> {
  // Already materialized (a re-sent / resumed plan carries its parentTaskId) — don't create a
  // second childless goal task or re-POST the subtasks (whose ids would collide).
  if (plan.parentTaskId) return { parentTaskId: plan.parentTaskId };

  const parent = await api.request<Task>('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title: plan.goal,
      projectId: opts.projectId ?? null,
      description: 'Lucid conductor fleet goal.',
    }),
  });

  for (const w of integrationOrder(plan)) {
    try {
      await api.request<Task>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          id: w.workerId,
          title: w.title,
          parentTaskId: parent.id,
          description: workerDescription(w.brief, w.ownedPaths),
          priority: clampPriority(w.mergeOrder),
          status: 'pending',
        }),
      });
    } catch (err) {
      console.error(
        `[conduct] could not create subtask for worker "${w.title}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  return { parentTaskId: parent.id };
}

/** Write a worker's lane state back to its subtask. Best-effort — a task API hiccup must never
 *  stall the fleet, so this swallows its own errors. */
export async function syncWorkerStatus(
  api: Api,
  workerId: string,
  status: WorkerStatus,
): Promise<void> {
  try {
    await api.request(`/api/tasks/${workerId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: workerStatusToTaskStatus(status) }),
    });
  } catch {
    // Best-effort: the fleet runs regardless of whether the backlog can be updated.
  }
}
