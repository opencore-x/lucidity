import { createFixtures } from '../../fixtures.mjs';
export const projectId = '019c0000-0000-7000-8000-000000000064';
export const taskId = index => `019c0000-0000-7000-8000-${(1000 + index).toString(16).padStart(12, '0')}`;
export function task(id, project_id = projectId, values = {}) {
  return { id, title: 'Offline task', description: '', project_id, parent_id: null, status: 'pending', due_at: null, deleted_at: null, deletion_batch: null, occurrence: 0, recurring: false, ...values };
}
export async function seed(backend, size = 1000) {
  const fixture = createFixtures(size);
  const accountName = Object.fromEntries(Object.entries(fixture.accounts).map(([name, id]) => [id, name]));
  await backend.transaction(async db => {
    for (const membership of fixture.memberships) await db.query('INSERT INTO members VALUES($1,$2)', [membership.projectId, accountName[membership.accountId]]);
    for (const project of fixture.projects) await backend.put(db, 'projects', { id: project.id, name: project.title, owner: 'owner' }, project.id);
    for (const row of fixture.tasks) await backend.put(db, 'tasks', task(row.id, row.projectId, {
      title: row.title, description: row.description, parent_id: row.parentTaskId,
      status: row.status, due_at: row.dueDate ? Date.parse(row.dueDate) : null,
      occurrence: row.occurrenceId ? 1 : 0, recurring: !!row.recurringFrequency, priority: row.priority,
    }), row.projectId);
  });
}
