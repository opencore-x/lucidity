import { db } from './db.js';
import { projects, eq, sql } from '@lucidity/db';

/**
 * Claim the next per-project task number.
 *
 * A single UPDATE ... RETURNING, so two concurrent creates can't be handed the
 * same number. The old MAX(task_number)+1 could: both reads saw the same max,
 * both wrote, one hit the unique constraint and 500'd. It also reused a number
 * whenever the highest task moved away or was deleted, so two different tasks
 * could each have been PROJ-5 — which is exactly the guarantee an identifier
 * people quote out loud has to keep.
 *
 * Monotonic, so a hole stays a hole. Same as GitHub issue numbers.
 *
 * Lives here rather than in tasks.ts because a procurement ticket is a task and
 * has to draw from the same counter — two allocators over one column is how you
 * get PROC-142 twice.
 */
export async function allocateTaskNumber(projectId: string): Promise<number> {
  const [row] = await db
    .update(projects)
    .set({ nextTaskNumber: sql`${projects.nextTaskNumber} + 1` })
    .where(eq(projects.id, projectId))
    .returning({ next: projects.nextTaskNumber });
  // RETURNING gives the value AFTER the increment, so the allocated one is
  // whatever it was before.
  return (row?.next ?? 2) - 1;
}
