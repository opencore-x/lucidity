import type { Organization, Project } from '@lucidity/shared';

export function teamOrganization(organizations: Organization[], selectedId: string | null) {
  return organizations.find((org) => org.id === selectedId) ?? organizations[0];
}

export function filterOrganizations(organizations: Organization[], search: string) {
  const query = search.trim().replace(/^@/, '').toLocaleLowerCase();
  return organizations
    .filter((org) =>
      [org.name, org.handle].some((value) => value.toLocaleLowerCase().includes(query))
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function teamProjects(projects: Project[], organizationId: string | undefined) {
  if (!organizationId) return [];
  return projects
    .filter((project) => project.organizationId === organizationId && !project.isArchived)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function canUseTeamTools(role: Organization['viewerRole']) {
  return role === 'owner' || role === 'admin' || role === 'member';
}

export const TEAM_ROLE_LABELS = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  guest: 'Guest',
} as const;
