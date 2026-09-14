import test from 'node:test';
import assert from 'node:assert/strict';
import type { Organization, Project } from '@lucidity/shared';
import { canUseTeamTools, filterOrganizations, teamOrganization, teamProjects } from './teams';

const organizations = [
  { id: 'one', name: 'Opencore', handle: 'opencore' },
  { id: 'two', name: 'Design Studio', handle: 'studio' },
] as Organization[];

test('selection falls back to a current membership after an organization is left or an account changes', () => {
  assert.equal(teamOrganization(organizations, 'two')?.id, 'two');
  assert.equal(teamOrganization(organizations, 'former-organization')?.id, 'one');
  assert.equal(teamOrganization([], 'one'), undefined);
});

test('organization search matches names and @handles without changing the membership order', () => {
  assert.deepEqual(filterOrganizations(organizations, ' @STUDIO ').map((org) => org.id), ['two']);
  assert.deepEqual(filterOrganizations(organizations, 'core').map((org) => org.id), ['one']);
  assert.deepEqual(filterOrganizations(organizations, '').map((org) => org.id), ['two', 'one']);
  assert.deepEqual(organizations.map((org) => org.id), ['one', 'two']);
  assert.deepEqual(filterOrganizations(organizations, 'missing'), []);
});

test('Teams never includes personal, archived, or another organization’s projects', () => {
  const projects = [
    { id: 'personal', name: 'Personal', organizationId: null },
    { id: 'other', name: 'Other', organizationId: 'two' },
    { id: 'archived', name: 'Archived', organizationId: 'one', isArchived: true },
    { id: 'z', name: 'Zebra', organizationId: 'one' },
    { id: 'a', name: 'Alpha', organizationId: 'one' },
  ] as Project[];
  assert.deepEqual(teamProjects(projects, 'one').map((project) => project.id), ['a', 'z']);
  assert.deepEqual(teamProjects(projects, undefined), []);
});

test('guests and unknown roles are not offered organization-wide requests or standups', () => {
  assert.equal(canUseTeamTools('guest'), false);
  assert.equal(canUseTeamTools(undefined), false);
  for (const role of ['owner', 'admin', 'member'] as const) assert.equal(canUseTeamTools(role), true);
});
