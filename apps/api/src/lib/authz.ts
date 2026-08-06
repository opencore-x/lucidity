import { projects, projectMembers, tasks, eq, and, or, isNull, inArray, sql } from '@lucidity/db';
import type { SQL } from '@lucidity/db';
import { db } from './db.js';
import { forbiddenError, notFoundError } from './errors.js';
import {
  decideProjectAccess,
  type AccessMode,
  type MemberAccess,
} from './authz-policy.js';

export {
  decideProjectAccess,
  type AccessMode,
  type MemberAccess,
  type ProjectVisibility,
  type ProjectAccessContext,
} from './authz-policy.js';

/**
 * Central authorization seam for project-scoped access.
 *
 * Lucidity historically inlined access control as `eq(table.userId, user.id)`
 * everywhere — that is owner-only authentication, not authorization. These
 * helpers replace that pattern so projects can be shared (members) or public.
 * The actual allow/deny rule lives in the pure `decideProjectAccess` policy;
 * everything here just loads the context from the database.
 */

/**
 * Project IDs the user may act on, for `mode`:
 *   read  → owned ∪ all memberships
 *   write → owned ∪ memberships with 'edit' access
 *
 * Used to scope list/collection queries (e.g. `inArray(projects.id, ids)`).
 *
 * Public projects are deliberately NOT included. `visibility: 'public'` means
 * "anyone with the link may read it" — reachable by id through
 * `assertProjectAccess`, and served unauthenticated by routes/public.ts. It does
 * not mean "enumerable". This function only ever feeds enumeration (lists,
 * search, aggregates, link validation), so folding public in here put every
 * public project in the database into every user's /projects, /tasks, /today,
 * /week, /milestones and /search — turning `?q=` into a cross-tenant grep over
 * strangers' task titles, descriptions and comment bodies.
 */
export async function accessibleProjectIds(
  userId: string,
  mode: AccessMode = 'read',
): Promise<string[]> {
  const ids = new Set<string>();

  const owned = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.userId, userId));
  for (const row of owned) ids.add(row.id);

  const memberships = await db
    .select({ projectId: projectMembers.projectId, access: projectMembers.access })
    .from(projectMembers)
    .where(eq(projectMembers.userId, userId));
  for (const m of memberships) {
    if (mode === 'read' || m.access === 'edit') ids.add(m.projectId);
  }

  return [...ids];
}

/**
 * Assert that `userId` may `read`/`write` `projectId`.
 * Throws `notFoundError` if the project does not exist, `forbiddenError` if it
 * exists but the user lacks the required access. Resolves silently when allowed.
 */
export async function assertProjectAccess(
  userId: string,
  projectId: string,
  mode: AccessMode,
): Promise<void> {
  const [project] = await db
    .select({ userId: projects.userId, visibility: projects.visibility })
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project) throw notFoundError('Project not found');

  const isOwner = project.userId === userId;

  let memberAccess: MemberAccess | null = null;
  if (!isOwner) {
    const [membership] = await db
      .select({ access: projectMembers.access })
      .from(projectMembers)
      .where(
        and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)),
      );
    memberAccess = membership?.access ?? null;
  }

  const allowed = decideProjectAccess(mode, {
    isOwner,
    memberAccess,
    visibility: project.visibility,
  });

  if (!allowed) throw forbiddenError();
}

/**
 * The current user's effective access to a project, for client-side gating.
 * 'owner' and 'edit' may mutate; 'view' is read-only.
 */
export type ProjectAccessLevel = 'owner' | 'edit' | 'view';

/**
 * Resolve each given project's access level for `userId` in one batched query.
 * Owner → 'owner'; otherwise the membership access ('edit'/'view') if any;
 * otherwise 'view' (the project is only reachable via public visibility, which
 * is read-only). Callers pass projects already scoped to what the user may read,
 * so every project resolves to a level. Returns a map keyed by project id.
 */
export async function resolveProjectAccessLevels(
  userId: string,
  projectRows: { id: string; userId: string }[],
): Promise<Map<string, ProjectAccessLevel>> {
  const levels = new Map<string, ProjectAccessLevel>();
  const nonOwned: string[] = [];
  for (const p of projectRows) {
    if (p.userId === userId) levels.set(p.id, 'owner');
    else nonOwned.push(p.id);
  }

  if (nonOwned.length > 0) {
    const memberships = await db
      .select({ projectId: projectMembers.projectId, access: projectMembers.access })
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.userId, userId),
          inArray(projectMembers.projectId, nonOwned),
        ),
      );
    const byId = new Map(memberships.map((m) => [m.projectId, m.access]));
    for (const id of nonOwned) {
      levels.set(id, (byId.get(id) as ProjectAccessLevel | undefined) ?? 'view');
    }
  }

  return levels;
}

/**
 * Assert that `userId` is the OWNER of `projectId` (projects.userId). Used for
 * owner-only operations like managing members or changing visibility — a level
 * above the read/write access the membership model grants. Returns the project's
 * owner + visibility for convenience. Throws notFound if missing, forbidden if
 * the caller is not the owner.
 */
export async function assertProjectOwner(
  userId: string,
  projectId: string,
): Promise<{ userId: string; visibility: string }> {
  const [project] = await db
    .select({ userId: projects.userId, visibility: projects.visibility })
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project) throw notFoundError('Project not found');
  if (project.userId !== userId) {
    throw forbiddenError('Only the project owner can do this');
  }
  return project;
}

/**
 * Assert that `assigneeId` may be given a task sitting in `projectId`.
 *
 * An Inbox task (projectId null) is private to `creatorId`, so they are the only
 * person who can be assigned it. Otherwise the assignee must belong to the
 * project — owner or member.
 *
 * Note this deliberately does NOT accept `visibility: 'public'`. Public makes a
 * project readable by anyone signed in; letting that also make anyone
 * *assignable* would turn every public project into a way to put items in a
 * stranger's Today.
 */
export async function assertAssignable(
  assigneeId: string,
  projectId: string | null,
  creatorId: string,
): Promise<void> {
  if (!projectId) {
    if (assigneeId !== creatorId) {
      throw forbiddenError('An Inbox task can only be assigned to its owner');
    }
    return;
  }

  const [project] = await db
    .select({ userId: projects.userId })
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project) throw notFoundError('Project not found');
  if (project.userId === assigneeId) return;

  const [membership] = await db
    .select({ access: projectMembers.access })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, assigneeId)));

  if (!membership) {
    throw forbiddenError('That person does not have access to this project');
  }
}

/**
 * Assert that `userId` is the owner of, or a member of, `projectId` — i.e. that
 * they actually belong to the project, rather than merely being able to read it.
 *
 * This sits between `assertProjectAccess(…, 'read')` and `assertProjectOwner`,
 * and exists because read access is too weak a gate for anything describing the
 * people on a project: `visibility: 'public'` grants read to *every* signed-in
 * user, so gating a membership roster on read exposes the roster to strangers.
 */
export async function assertProjectMembership(
  userId: string,
  projectId: string,
): Promise<void> {
  const [project] = await db
    .select({ userId: projects.userId })
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project) throw notFoundError('Project not found');
  if (project.userId === userId) return;

  const [membership] = await db
    .select({ access: projectMembers.access })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));

  if (!membership) throw forbiddenError();
}

/**
 * Assert that `userId` may `read`/`write` a task. Project tasks are governed by
 * their project's access; Inbox tasks (projectId NULL) are personal and
 * owner-only. Pass the already-fetched task to avoid a redundant query.
 */
export async function assertTaskAccess(
  userId: string,
  task: { projectId: string | null; userId: string },
  mode: AccessMode,
): Promise<void> {
  if (task.projectId) {
    await assertProjectAccess(userId, task.projectId, mode);
    return;
  }
  if (task.userId !== userId) {
    throw mode === 'read' ? notFoundError('Task not found') : forbiddenError();
  }
}

/**
 * A drizzle WHERE condition scoping `tasks` to what `userId` may access for
 * `mode`: personal Inbox tasks (projectId NULL, owned) plus tasks in any
 * accessible project. Use for ORM `.where(...)` queries over tasks.
 */
export function taskAccessCondition(userId: string, accessibleIds: string[]): SQL {
  const inAccessibleProject =
    accessibleIds.length > 0 ? inArray(tasks.projectId, accessibleIds) : sql`false`;
  return or(
    and(isNull(tasks.projectId), eq(tasks.userId, userId))!,
    inAccessibleProject,
  )!;
}

/**
 * The same task scope as {@link taskAccessCondition}, expressed as a raw SQL
 * fragment for `db.execute` queries. Column names are unqualified to match the
 * existing raw-SQL call sites (single `tasks` table, no alias).
 */
export function taskAccessSql(userId: string, accessibleIds: string[]): SQL {
  const inAccessibleProject =
    accessibleIds.length > 0
      ? sql`project_id IN (${sql.join(
          accessibleIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : sql`false`;
  return sql`((project_id IS NULL AND user_id = ${userId}) OR ${inAccessibleProject})`;
}
