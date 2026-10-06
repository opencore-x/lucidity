export const seedTime = '2026-10-05T00:00:00.000Z';

export function fixtureId(value) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffffffff) {
    throw new RangeError('Fixture ID must fit in 48 bits');
  }
  return `019c0000-0000-7000-8000-${value.toString(16).padStart(12, '0')}`;
}

export function createFixtures(size = 1000) {
  if (!Number.isSafeInteger(size) || size < 3 || size > 100000) {
    throw new RangeError('Use between 3 and 100000 synthetic tasks');
  }
  const accounts = {
    owner: fixtureId(1),
    collaborator: fixtureId(2),
    outsider: fixtureId(3),
  };
  const projects = [
    { id: fixtureId(100), ownerId: accounts.owner, title: 'Private pilot project' },
    { id: fixtureId(101), ownerId: accounts.owner, title: 'Shared pilot project' },
  ];
  const memberships = [
    { projectId: projects[0].id, accountId: accounts.owner, role: 'owner' },
    { projectId: projects[1].id, accountId: accounts.owner, role: 'owner' },
    { projectId: projects[1].id, accountId: accounts.collaborator, role: 'editor' },
  ];
  const tasks = Array.from({ length: size }, (_, index) => ({
    id: fixtureId(1000 + index),
    ownerId: accounts.owner,
    projectId: projects[index < Math.ceil(size / 2) ? 0 : 1].id,
    parentTaskId: index === 1 ? fixtureId(1000) : null,
    title: `Pilot task ${String(index + 1).padStart(5, '0')}`,
    description: '',
    status: 'pending',
    priority: 500,
    dueDate: index === 2 ? '2026-10-05' : null,
    recurringFrequency: index === 2 ? 'daily' : null,
    occurrenceId: index === 2 ? fixtureId(999999) : null,
    updatedAt: seedTime,
  }));
  return { accounts, projects, memberships, tasks };
}
