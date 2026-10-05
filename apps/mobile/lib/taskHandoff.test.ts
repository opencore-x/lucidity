import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Project, Task } from '@lucidity/shared';
import { startTaskHandoff, taskHandoffPrompt } from './taskHandoff';

const task = {
  id: 'task-id',
  projectId: 'project-id',
  taskNumber: 42,
  title: 'Fix sign-in',
  description: 'Keep the session after relaunch.',
  status: 'pending',
  dueDate: null,
} as Task;
const project = { id: 'project-id', key: 'APP', name: 'Lucidity', userAccess: 'owner' } as Project;
function fixture() {
  const calls: string[] = [];
  const drafts: string[] = [];
  const deps = {
    load: async () => ({ task, project }),
    assertCurrent: () => {},
    ask: (prompt: string) => {
      calls.push('ask');
      drafts.push(prompt);
      return 'request';
    },
    createWorker: async (repo: string) => {
      calls.push(`create:${repo}`);
      return 'new-worker';
    },
    saveWorkerDraft: (worker: string, prompt: string) => {
      calls.push(`draft:${worker}`);
      drafts.push(prompt);
    },
    sendToWorker: (repo: string, worker: string, prompt: string): string | undefined => {
      calls.push(`send:${repo}:${worker}`);
      drafts.push(prompt);
      return 'request';
    },
  };
  return { calls, drafts, deps };
}

test('coding creates a fresh worker before sending, preserving a recoverable draft until submission', async () => {
  const { calls, drafts, deps } = fixture();
  const result = await startTaskHandoff(task.id, { kind: 'worker', repoId: 'lucidity' }, deps);
  assert.deepEqual(result, { kind: 'worker', workerId: 'new-worker' });
  assert.deepEqual(calls, [
    'create:lucidity',
    'draft:new-worker',
    'send:lucidity:new-worker',
    'draft:new-worker',
  ]);
  assert.equal(drafts[0], drafts[1]);
  assert.equal(drafts[2], '');
  assert.match(drafts[0], /APP-42/);
  assert.match(drafts[0], /new isolated worker/);
});

test('a refused send keeps its task context in the existing new worker', async () => {
  const { drafts, deps } = fixture();
  deps.sendToWorker = () => undefined;
  assert.deepEqual(await startTaskHandoff(task.id, { kind: 'worker', repoId: 'lucidity' }, deps), {
    kind: 'worker',
    workerId: 'new-worker',
  });
  assert.equal(drafts.length, 1);
  assert.match(drafts[0], /task-id/);
});

test('an immediately created worktree receives its task while setup continues in the background', async () => {
  const { calls, drafts, deps } = fixture();
  const result = await startTaskHandoff(task.id, { kind: 'worker', repoId: 'lucidity' }, {
    ...deps,
    createWorker: (repo) => { calls.push(`create:${repo}`); return 'new-worker'; },
  });
  assert.deepEqual(result, { kind: 'worker', workerId: 'new-worker' });
  assert.deepEqual(calls, ['create:lucidity', 'draft:new-worker', 'send:lucidity:new-worker', 'draft:new-worker']);
  assert.match(drafts[1], /APP-42/);
});

test('general work carries task context to Lucid without starting code', async () => {
  const { calls, drafts, deps } = fixture();
  assert.deepEqual(await startTaskHandoff(task.id, { kind: 'lucid' }, deps), { kind: 'lucid' });
  assert.deepEqual(calls, ['ask']);
  assert.match(drafts[0], /Do not modify a repository/);
  assert.match(drafts[0], /Keep the session after relaunch/);
});

test('lost access, deletion and a changed account never dispatch work', async () => {
  for (const load of [
    async () => ({ task, project: { ...project, userAccess: 'view' as const } }),
    async () => ({ task: { ...task, deletedAt: new Date() }, project }),
    async () => ({ task: { ...task, id: 'different-task' }, project }),
  ]) {
    const { calls, deps } = fixture();
    await assert.rejects(
      startTaskHandoff(task.id, { kind: 'lucid' }, { ...deps, load }),
      /unavailable/,
    );
    assert.deepEqual(calls, []);
  }
  const { calls, deps } = fixture();
  let assertions = 0;
  deps.assertCurrent = () => {
    if (++assertions === 2) throw new Error('Computer changed');
  };
  await assert.rejects(
    startTaskHandoff(task.id, { kind: 'worker', repoId: 'lucidity' }, deps),
    /Computer changed/,
  );
  assert.deepEqual(calls, ['create:lucidity']);
});

test('failed worker creation never sends to a fallback checkout', async () => {
  const { calls, deps } = fixture();
  await startTaskHandoff(
    task.id,
    { kind: 'worker', repoId: 'lucidity' },
    {
      ...deps,
      createWorker: async () => null,
    },
  );
  assert.deepEqual(calls, []);
});

test('long descriptions fit the Ask wire limit even with JSON escaping', () => {
  const prompt = taskHandoffPrompt(
    { task: { ...task, description: '\u0000'.repeat(10000) }, project },
    { kind: 'lucid' },
  );
  assert.ok(prompt.length < 8000);
  const context = JSON.parse(prompt.split('\n\n')[1]);
  assert.equal(context.id, task.id);
  assert.equal(context.descriptionTruncated, true);
});
