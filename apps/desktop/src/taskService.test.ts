import test from 'node:test';
import assert from 'node:assert/strict';
import { TaskService } from './taskService.js';

const id = '019c3705-bee7-7d39-aed8-18bfd0344ae1';
test('task operations restrict routes and credentials to the current account', async () => {
  const calls: { url: URL; init: RequestInit }[] = [];
  const service = new TaskService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: id, credential: 'secret' }),
    fetch: async (url, init) => { calls.push({ url: url as URL, init: init! }); return Response.json({ tasks: [], total: 0, hasMore: false }); } });
  await service.call('taskList', { projectId: null, offset: 100, open: true });
  assert.equal(calls[0].url.pathname, '/api/tasks');
  assert.equal(calls[0].url.searchParams.get('project_id'), 'none');
  assert.equal(calls[0].url.searchParams.get('offset'), '100');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer secret');
  await assert.rejects(service.call('taskGet', { id: '../auth' }));
  await assert.rejects(service.call('taskList', { url: 'https://other.invalid' }));
  await assert.rejects(service.call('constructor', {}));
  assert.equal(calls.length, 1);
});

test('sign-out during an API response cannot disclose the previous account', async () => {
  let signedIn = true;
  const service = new TaskService({ apiUrl: 'https://fixture.invalid', session: () => signedIn ? { accountId: id, credential: 'secret' } : undefined,
    fetch: async () => { signedIn = false; return Response.json([]); } });
  await assert.rejects(service.call('taskProjects', undefined), /Account changed/);
  await assert.rejects(service.call('taskProjects', undefined), /Sign in/);
});

test('completion preserves the displayed occurrence and never retries a mutation', async () => {
  const calls: RequestInit[] = [];
  const service = new TaskService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: id, credential: 'secret' }),
    fetch: async (_url, init) => { calls.push(init!); return Response.json({ error: 'Occurrence changed' }, { status: 409 }); } });
  await assert.rejects(service.call('taskComplete', { id, state: 'completed', occurrenceId: id }), /Occurrence changed/);
  assert.deepEqual(JSON.parse(calls[0].body as string), { state: 'completed', occurrenceId: id });
  assert.equal(calls.length, 1);
});

test('task edits do not inject defaults or accept arbitrary fields', async () => {
  let body: unknown;
  const service = new TaskService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: id, credential: 'secret' }),
    fetch: async (_url, init) => { body = JSON.parse(init!.body as string); return Response.json({ error: 'Test failure' }, { status: 500 }); } });
  await assert.rejects(service.call('taskUpdate', { id, changes: { title: 'New title' } }), /Test failure/);
  assert.deepEqual(body, { title: 'New title' });
  await assert.rejects(service.call('taskUpdate', { id, changes: { userId: id } }));
});

test('task activity validates pages and sends opaque cursors only to the task endpoint', async () => {
  const urls: URL[] = [];
  let page: unknown = { events: [], nextCursor: 'previous page' };
  const service = new TaskService({ apiUrl: 'https://fixture.invalid', session: () => ({ accountId: id, credential: 'secret' }),
    fetch: async url => { urls.push(url as URL); return Response.json(page); } });
  assert.deepEqual(await service.call('taskActivity', { id, cursor: 'opaque&limit=100' }), page);
  assert.equal(urls[0].pathname, `/api/tasks/${id}/activity`);
  assert.deepEqual([...urls[0].searchParams], [['limit', '50'], ['cursor', 'opaque&limit=100']]);
  await assert.rejects(service.call('taskActivity', { id, cursor: 'a'.repeat(501) }));
  await assert.rejects(service.call('taskActivity', { id, url: '/other' }));
  assert.equal(urls.length, 1);
  page = { events: [{ id }], nextCursor: null };
  await assert.rejects(service.call('taskActivity', { id }));
});

test('task identifiers resolve to the task that answers to them and nothing else', async () => {
  const task = { id, userId: id, projectId: null, milestoneId: null, parentTaskId: null, assigneeId: null, title: 'Synthetic task',
    description: null, status: 'pending', priority: 500, position: null, taskNumber: 638, completedAt: null, dueDate: null,
    reminderAt: null, recurringFrequency: null, reviewedAt: null, activeTimerStartedAt: null, totalElapsedSeconds: 0,
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
  const urls: URL[] = [];
  let reply = (): Response => Response.json({ task, identifier: 'LUCI-638', matchedOn: 'LUCI-638', redirected: false });
  let signedIn = true;
  const service = new TaskService({ apiUrl: 'https://fixture.invalid', session: () => signedIn ? { accountId: id, credential: 'secret' } : undefined,
    fetch: async url => { urls.push(url as URL); return reply(); } });
  assert.equal((await service.call('taskResolve', { identifier: 'LUCI-638' }) as { id: string }).id, id);
  assert.equal(urls[0].pathname, '/api/tasks/by-identifier/LUCI-638');
  assert.equal(urls[0].search, '');
  for (const identifier of ['luci-638', 'LUCI-0', '../auth', 'LUCI-638?project_id=x', 'LUCI-638/comments'])
    await assert.rejects(service.call('taskResolve', { identifier }), Error, identifier);
  await assert.rejects(service.call('taskResolve', { identifier: 'LUCI-638', projectId: id }));
  assert.equal(urls.length, 1);
  reply = () => Response.json({ error: 'Task not found' }, { status: 404 });
  await assert.rejects(service.call('taskResolve', { identifier: 'LUCI-638' }), /deleted or your account does not have access/);
  reply = () => Response.json({ error: 'Ambiguous', code: 'AMBIGUOUS_IDENTIFIER' }, { status: 409 });
  await assert.rejects(service.call('taskResolve', { identifier: 'LUCI-638' }), /LUCI-638 matches tasks in more than one project/);
  reply = () => Response.json({ task, identifier: 'LUCI-640', matchedOn: 'LUCI-639', redirected: true });
  await assert.rejects(service.call('taskResolve', { identifier: 'LUCI-638' }), /could not be opened/);
  reply = () => { signedIn = false; return Response.json({ task, identifier: 'LUCI-638', matchedOn: 'LUCI-638', redirected: false }); };
  await assert.rejects(service.call('taskResolve', { identifier: 'LUCI-638' }), /Account changed/);
});
