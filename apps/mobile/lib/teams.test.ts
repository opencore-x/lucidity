import test from 'node:test';
import assert from 'node:assert/strict';
import type { Organization, Project } from '@lucidity/shared';
import {
  canUseTeamTools,
  filterOrganizations,
  procurementDestination,
  teamOrganization,
  teamProjects,
} from './teams';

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
  assert.deepEqual(
    filterOrganizations(organizations, ' @STUDIO ').map((org) => org.id),
    ['two']
  );
  assert.deepEqual(
    filterOrganizations(organizations, 'core').map((org) => org.id),
    ['one']
  );
  assert.deepEqual(
    filterOrganizations(organizations, '').map((org) => org.id),
    ['two', 'one']
  );
  assert.deepEqual(
    organizations.map((org) => org.id),
    ['one', 'two']
  );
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
  assert.deepEqual(
    teamProjects(projects, 'one').map((project) => project.id),
    ['a', 'z']
  );
  assert.deepEqual(teamProjects(projects, undefined), []);
});

test('guests and unknown roles are not offered organization-wide requests or standups', () => {
  assert.equal(canUseTeamTools('guest'), false);
  assert.equal(canUseTeamTools(undefined), false);
  for (const role of ['owner', 'admin', 'member'] as const)
    assert.equal(canUseTeamTools(role), true);
});

test('Procurement project links open tickets for members of the correct organization', () => {
  const project = { key: 'PROC', organizationId: 'two' };
  for (const viewerRole of ['owner', 'admin', 'member'] as const) {
    const memberships = organizations.map((org) => ({ ...org, viewerRole }));
    assert.equal(procurementDestination(project, memberships), '/procurement/two');
  }
  assert.equal(
    procurementDestination(project, [{ ...organizations[0]!, viewerRole: 'owner' }]),
    null
  );
  assert.equal(
    procurementDestination(project, [{ ...organizations[1]!, viewerRole: 'guest' }]),
    null
  );
  assert.equal(procurementDestination(project, organizations), null);
});

test('normal and personal projects retain their project screen', () => {
  const memberships = [{ ...organizations[0]!, viewerRole: 'member' as const }];
  assert.equal(procurementDestination({ key: 'APP', organizationId: 'one' }, memberships), null);
  assert.equal(procurementDestination({ key: 'PROC', organizationId: null }, memberships), null);
  assert.equal(procurementDestination(undefined, memberships), null);
});
