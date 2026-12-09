import {
  MEMBER_ACCESS_VALUES,
  PROJECT_VISIBILITY_VALUES,
  ORG_ROLE_VALUES,
} from '@lucidity/shared';

export type AccessMode = 'read' | 'write';
export type MemberAccess = (typeof MEMBER_ACCESS_VALUES)[number];
export type ProjectVisibility = (typeof PROJECT_VISIBILITY_VALUES)[number];
export type OrgRole = (typeof ORG_ROLE_VALUES)[number];

export interface ProjectAccessContext {
  /**
   * Does the requesting user hold the project as its creator? See
   * {@link holdsAsCreator}: matching `projects.userId` is not enough inside an org.
   */
  isOwner: boolean;
  /** The user's membership access, or null if they are not a member. */
  memberAccess: MemberAccess | null;
  /** The project's visibility. */
  visibility: ProjectVisibility;
  /**
   * The user's role in the project's organization, or null when the project is
   * personal (organizationId IS NULL) or the user does not belong to that org.
   * A suspended member must be passed as null — suspension is an access decision,
   * and resolving it here would mean this function had to know about dates.
   */
  orgRole: OrgRole | null;
  /**
   * Was the user removed (suspended) from the project's organization? That beats
   * every grant they hold on it and leaves only what anyone with the link has.
   */
  removed?: boolean;
}

/**
 * `projects.userId` is ownership for a personal project. Inside an organization it
 * records who made it, which carries rights only while they are still a member.
 * `orgRole` is null for someone suspended, as well as for someone who left.
 */
export function holdsAsCreator(
  userId: string,
  project: { userId: string; organizationId: string | null },
  orgRole: OrgRole | null,
): boolean {
  return project.userId === userId && (!project.organizationId || orgRole !== null);
}

/**
 * Does belonging to the org grant blanket access to its projects?
 *
 * Yes for owner/admin/member, no for guest. A guest is a contractor: they reach
 * an org project only through an explicit project membership, and must not be
 * able to *discover* the rest. Everyone else gets the small-company default that
 * Linear also picks — work is visible across the org unless deliberately fenced.
 */
function orgGrantsAccess(orgRole: OrgRole | null): boolean {
  return orgRole !== null && orgRole !== 'guest';
}

/**
 * Pure authorization decision — the single source of truth for who may
 * read/write a project. Kept free of DB access so it can be unit-tested
 * exhaustively; the DB-backed wrappers in authz.ts build the context and
 * delegate here.
 *
 *   read  = owner OR member (any access) OR public OR in the org (not guest)
 *   write = owner OR (member AND access = 'edit') OR in the org (not guest)
 *   removed from the org = public read only
 *
 * Visibility only matters when it is `public`. `shared` grants nothing beyond
 * `private`: membership is how a project is shared.
 *
 * `access` is a consumer-style view/edit picker (Google-Docs model), not RBAC,
 * and the org roles are four rungs rather than a role system for the same reason.
 */
export function decideProjectAccess(mode: AccessMode, ctx: ProjectAccessContext): boolean {
  if (ctx.removed) return mode === 'read' && ctx.visibility === 'public';

  if (ctx.isOwner) return true;

  if (orgGrantsAccess(ctx.orgRole)) return true;

  if (mode === 'read') {
    return ctx.memberAccess !== null || ctx.visibility === 'public';
  }

  // write
  return ctx.memberAccess === 'edit';
}

/**
 * Who may perform the owner-only operations — deleting the project, changing its
 * visibility, managing its members.
 *
 * For a personal project that is the owner alone. For a project inside an org it
 * is also the org's admins and owners, because otherwise a company could not
 * administer its own projects, and an employee leaving would strand every
 * project they happened to create. A plain org member does NOT qualify: they can
 * do the work, they cannot destroy the container.
 */
export function decideProjectOwnerAccess(
  ctx: Pick<ProjectAccessContext, 'isOwner' | 'orgRole'>,
): boolean {
  if (ctx.isOwner) return true;
  return ctx.orgRole === 'owner' || ctx.orgRole === 'admin';
}
