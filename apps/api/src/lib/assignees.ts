import { users, eq, inArray } from '@lucidity/db';
import { db } from './db.js';

type WithAssigneeId = { assigneeId: string | null };

/**
 * Attach the assignee's public identity to each task.
 *
 * A separate pass rather than a join, for two reasons: the list queries use
 * `db.select()` for the whole row, so joining would mean naming every column by
 * hand and re-naming them on every schema change; and a board tends to have far
 * more tasks than distinct assignees, so one `IN` over the deduped ids is less
 * work than a join fanning identity across every row.
 *
 * No email, same reason the project and org rosters carry none — this is shown
 * to everyone who can see the task.
 */
export async function withAssignees<T extends WithAssigneeId>(
  rows: T[],
): Promise<(T & { assignee: AssigneeIdentity | null })[]> {
  const ids = [...new Set(rows.map((r) => r.assigneeId).filter((id): id is string => !!id))];
  if (ids.length === 0) {
    return rows.map((r) => ({ ...r, assignee: null }));
  }

  const people = await db
    .select({
      id: users.id,
      name: users.name,
      handle: users.handle,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(ids.length === 1 ? eq(users.id, ids[0]!) : inArray(users.id, ids));

  const byId = new Map(people.map((p) => [p.id, p]));
  return rows.map((r) => ({
    ...r,
    assignee: r.assigneeId ? (byId.get(r.assigneeId) ?? null) : null,
  }));
}

export type AssigneeIdentity = {
  id: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
};
