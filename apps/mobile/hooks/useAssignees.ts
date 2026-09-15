import * as React from 'react';
import { useProjectMembers } from '@/hooks/useProjectMembers';
import { useOrganizationMembers } from '@/hooks/useOrganizations';
import { useMe } from '@/hooks/useMe';
import type { Project } from '@lucidity/shared';

export type Assignee = {
  id: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
};

/**
 * Who can be given a task in `project`.
 *
 * Mirrors what the API will actually accept (`assertAssignable`): the project's
 * owner, anyone with an explicit project membership, and — when the project sits
 * in an organization — everyone in that org except guests. Offering a name the
 * server would refuse is worse than offering too few, so this deliberately does
 * not include people reachable only through public visibility. A project being
 * publicly readable doesn't make every signed-in user assignable, or every public
 * project becomes a way to drop items into a stranger's Today.
 *
 * Returns an empty list for an Inbox task, where the only valid assignee is you
 * and a picker would be noise.
 */
export function useAssignees(project: Project | undefined): Assignee[] {
  return useAssigneeOptions(project).assignees;
}

/** The same candidates, with loading/retry state for menus opened from a list. */
export function useAssigneeOptions(project: Project | undefined) {
  const meQuery = useMe();
  const projectMembersQuery = useProjectMembers(project?.id);
  const orgMembersQuery = useOrganizationMembers(project?.organizationId ?? undefined);
  const { data: me } = meQuery;
  const { data: projectMembers = [] } = projectMembersQuery;
  const { data: orgMembers = [] } = orgMembersQuery;

  const assignees = React.useMemo(() => {
    if (!project) return [];

    const byId = new Map<string, Assignee>();

    // The owner is always assignable and may hold no membership row of their own.
    if (me && project.userId === me.id) {
      byId.set(me.id, {
        id: me.id,
        name: me.name,
        handle: me.handle ?? null,
        avatarUrl: me.avatarUrl ?? null,
      });
    }

    for (const m of projectMembers) {
      byId.set(m.userId, {
        id: m.userId,
        name: m.name,
        handle: m.handle,
        avatarUrl: m.avatarUrl,
      });
    }

    for (const m of orgMembers) {
      // Guests reach a project only through an explicit membership, which the
      // loop above already covered. Suspended people aren't in the org any more.
      if (m.role === 'guest' || m.suspendedAt) continue;
      byId.set(m.userId, {
        id: m.userId,
        name: m.name,
        handle: m.handle,
        avatarUrl: m.avatarUrl,
      });
    }

    // Whoever is looking can always take a task in a project they can write to.
    if (me && !byId.has(me.id)) {
      byId.set(me.id, {
        id: me.id,
        name: me.name,
        handle: me.handle ?? null,
        avatarUrl: me.avatarUrl ?? null,
      });
    }

    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [project, projectMembers, orgMembers, me]);

  return {
    assignees,
    isLoading: meQuery.isLoading || projectMembersQuery.isLoading || orgMembersQuery.isLoading,
    isError: meQuery.isError || projectMembersQuery.isError || orgMembersQuery.isError,
    refetch: () =>
      Promise.all([
        meQuery.refetch(),
        ...(project ? [projectMembersQuery.refetch()] : []),
        ...(project?.organizationId ? [orgMembersQuery.refetch()] : []),
      ]),
  };
}
