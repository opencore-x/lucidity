import {
  projects,
  projectMembers,
  organizationMembers,
  tasks,
  eq,
  and,
  or,
  isNull,
  inArray,
  sql,
} from '@lucidity/db';
import type { SQL } from '@lucidity/db';
import { ORG_ROLE_RANK } from '@lucidity/shared';
import { db } from './db.js';
import { forbiddenError, notFoundError } from './errors.js';
import {
  decideProjectAccess,
  decideProjectOwnerAccess,
  type AccessMode,
  type MemberAccess,
  type OrgRole,
} from './authz-policy.js';

export {
  decideProjectAccess,
  decideProjectOwnerAccess,
  type AccessMode,
  type MemberAccess,
  type OrgRole,
  type ProjectVisibility,
  type ProjectAccessContext,
} from './authz-policy.js';

/**
 * The user's role in each org they belong to, keyed by organization id.
 *
 * Suspended members are omitted entirely, so every caller gets the "no longer
 * has access" answer without having to remember to check a date. That is the
 * whole of offboarding as far as authorization is concerned.
 */
async function orgRolesFor(userId: string): Promise<Map<string, OrgRole>> {
  const rows = await db
    .select({ organizationId: organizationMembers.organizationId, role: organizationMembers.role })
    .from(organizationMembers)
    .where(
      and(eq(organizationMembers.userId, userId), isNull(organizationMembers.suspendedAt)),
    );
  return new Map(rows.map((r) => [r.organizationId, r.role]));
}

/**
 * The caller's role in the org owning `organizationId`, or null when the project
 * is personal or they are not a member. Single-project counterpart to
 * {@link orgRolesFor}.
 */
export async function orgRoleFor(
  userId: string,
  organizationId: string | null,
): Promise<OrgRole | null> {
  if (!organizationId) return null;
  const [row] = await db
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.userId, userId),
        isNull(organizationMembers.suspendedAt),
      ),
    );
  return row?.role ?? null;
}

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
 * Assert the caller holds at least `minRole` in `organizationId`.
 *
 * Ranked rather than exact so callers read as a threshold ("admin or above"),
 * which is the same shape the capability→minimum-role settings map will use.
 * Returns the caller's actual role so handlers don't re-query it.
 *
 * 404 rather than 403 for a non-member: an org someone isn't in shouldn't be
 * confirmed to exist by probing its id.
 */
export async function assertOrgRole(
  userId: string,
  organizationId: string,
  minRole: OrgRole,
): Promise<OrgRole> {
  const role = await orgRoleFor(userId, organizationId);
  if (role === null) throw notFoundError('Organization not found');
  if (ORG_ROLE_RANK[role] < ORG_ROLE_RANK[minRole]) {
    throw forbiddenError(`This needs ${minRole} access`);
  }
  return role;
}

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

  // Independent lookups, so they run together: every one is a database round trip.
  const [owned, memberships, orgRoles] = await Promise.all([
    db.select({ id: projects.id }).from(projects).where(eq(projects.userId, userId)),
    db
      .select({ projectId: projectMembers.projectId, access: projectMembers.access })
      .from(projectMembers)
      .where(eq(projectMembers.userId, userId)),
    orgRolesFor(userId),
  ]);
  for (const row of owned) ids.add(row.id);
  for (const m of memberships) {
    if (mode === 'read' || m.access === 'edit') ids.add(m.projectId);
  }

  // Everything owned by an org the user belongs to. Guests are excluded: they
  // reach an org project only through the explicit membership handled above,
  // which is what stops them enumerating the rest of the org's work.
  const grantingOrgIds = [...orgRoles.entries()]
    .filter(([, role]) => role !== 'guest')
    .map(([orgId]) => orgId);

  if (grantingOrgIds.length > 0) {
    const orgProjects = await db
      .select({ id: projects.id })
      .from(projects)
      .where(inArray(projects.organizationId, grantingOrgIds));
    for (const row of orgProjects) ids.add(row.id);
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
    .select({
      userId: projects.userId,
      visibility: projects.visibility,
      organizationId: projects.organizationId,
    })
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

  const orgRole = isOwner ? null : await orgRoleFor(userId, project.organizationId);

  const allowed = decideProjectAccess(mode, {
    isOwner,
    memberAccess,
    visibility: project.visibility,
    orgRole,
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
  projectRows: { id: string; userId: string; organizationId?: string | null }[],
): Promise<Map<string, ProjectAccessLevel>> {
  const levels = new Map<string, ProjectAccessLevel>();
  const nonOwned: typeof projectRows = [];
  for (const p of projectRows) {
    if (p.userId === userId) levels.set(p.id, 'owner');
    else nonOwned.push(p);
  }

  if (nonOwned.length > 0) {
    const nonOwnedIds = nonOwned.map((p) => p.id);
    const memberships = await db
      .select({ projectId: projectMembers.projectId, access: projectMembers.access })
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.userId, userId),
          inArray(projectMembers.projectId, nonOwnedIds),
        ),
      );
    const byId = new Map(memberships.map((m) => [m.projectId, m.access]));

    // Only pay for the org lookup if one of these projects actually sits in an org.
    const anyOrg = nonOwned.some((p) => p.organizationId);
    const orgRoles = anyOrg ? await orgRolesFor(userId) : new Map<string, OrgRole>();

    for (const p of nonOwned) {
      const orgRole = p.organizationId ? (orgRoles.get(p.organizationId) ?? null) : null;
      // An org admin/owner administers the project, so they see it as 'owner' —
      // that is what gates the delete and visibility affordances client-side.
      if (decideProjectOwnerAccess({ isOwner: false, orgRole })) {
        levels.set(p.id, 'owner');
        continue;
      }
      // A plain org member can edit even without an explicit project membership.
      if (orgRole !== null && orgRole !== 'guest') {
        levels.set(p.id, 'edit');
        continue;
      }
      levels.set(p.id, (byId.get(p.id) as ProjectAccessLevel | undefined) ?? 'view');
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
    .select({
      userId: projects.userId,
      visibility: projects.visibility,
      organizationId: projects.organizationId,
    })
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project) throw notFoundError('Project not found');

  const isOwner = project.userId === userId;
  const orgRole = isOwner ? null : await orgRoleFor(userId, project.organizationId);

  if (!decideProjectOwnerAccess({ isOwner, orgRole })) {
    throw forbiddenError(
      project.organizationId
        ? 'Only the project owner or an organization admin can do this'
        : 'Only the project owner can do this',
    );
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
    .select({ userId: projects.userId, organizationId: projects.organizationId })
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project) throw notFoundError('Project not found');
  if (project.userId === assigneeId) return;

  const [membership] = await db
    .select({ access: projectMembers.access })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, assigneeId)));

  if (membership) return;

  // Anyone in the owning org (bar guests) can be handed work in it without
  // needing an explicit per-project row.
  const orgRole = await orgRoleFor(assigneeId, project.organizationId);
  if (orgRole !== null && orgRole !== 'guest') return;

  throw forbiddenError('That person does not have access to this project');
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
    .select({ userId: projects.userId, organizationId: projects.organizationId })
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project) throw notFoundError('Project not found');
  if (project.userId === userId) return;

  const [membership] = await db
    .select({ access: projectMembers.access })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));

  if (membership) return;

  // Belonging to the owning org is belonging to the project, guests aside.
  const orgRole = await orgRoleFor(userId, project.organizationId);
  if (orgRole !== null && orgRole !== 'guest') return;

  throw forbiddenError();
}

/**
 * Assert that `userId` may `read`/`write` a task. Project tasks are governed by
 * their project's access; Inbox tasks (projectId NULL) are personal and
 * owner-only. Pass the already-fetched task to avoid a redundant query.
 */
export async function assertTaskAccess(
  userId: string,
  task: { id: string; projectId: string | null; userId: string },
  mode: AccessMode,
  options: { includeDeleted?: boolean } = {},
): Promise<void> {
  const [visible] = await db.select({ id: tasks.id }).from(tasks)
    .where(and(eq(tasks.id, task.id), taskPrivacyCondition(userId, options.includeDeleted)));
  if (!visible) throw notFoundError('Task not found');
  if (task.projectId) {
    await assertProjectAccess(userId, task.projectId, mode);
    return;
  }
  if (task.userId !== userId) {
    throw mode === 'read' ? notFoundError('Task not found') : forbiddenError();
  }
}

/** Private requests and their descendants keep the request's audience on every
 * task surface, including public project links. UNION also terminates bad cycles. */
export function taskPrivacyCondition(userId: string | null, includeDeleted = false): SQL {
  return sql`${includeDeleted ? sql`true` : isNull(tasks.deletedAt)} AND NOT EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT t.id, t.parent_task_id, t.user_id, t.assignee_id FROM tasks t WHERE t.id = ${tasks.id}
      UNION
      SELECT p.id, p.parent_task_id, p.user_id, p.assignee_id FROM tasks p
        JOIN ancestors a ON p.id = a.parent_task_id
    )
    SELECT 1 FROM ancestors a JOIN requests r ON r.task_id = a.id
    WHERE r.is_private AND NOT (
      coalesce(a.user_id = ${userId}::uuid OR a.assignee_id = ${userId}::uuid, false)
      OR EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = r.organization_id
        AND m.user_id = ${userId}::uuid AND m.suspended_at IS NULL AND m.role IN ('owner', 'admin'))
    )
  )`;
}

/**
 * A drizzle WHERE condition scoping `tasks` to what `userId` may access for
 * `mode`: personal Inbox tasks (projectId NULL, owned) plus tasks in any
 * accessible project. Use for ORM `.where(...)` queries over tasks.
 */
export function taskAccessCondition(userId: string, accessibleIds: string[], includeDeleted = false): SQL {
  const inAccessibleProject =
    accessibleIds.length > 0 ? inArray(tasks.projectId, accessibleIds) : sql`false`;
  return and(taskPrivacyCondition(userId, includeDeleted), or(
    and(isNull(tasks.projectId), eq(tasks.userId, userId))!,
    inAccessibleProject,
  ))!;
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
  return sql`((project_id IS NULL AND user_id = ${userId}) OR ${inAccessibleProject}) AND ${taskPrivacyCondition(userId)}`;
}
