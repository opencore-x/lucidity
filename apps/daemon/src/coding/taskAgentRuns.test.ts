import assert from 'node:assert/strict';
import { test } from 'node:test';
import { uuidv7 } from 'uuidv7';
import type { CodeRequest, TaskAgentRunAction, TaskAgentRunDelivery } from '@lucidity/shared';
import type { RuntimeStore } from '../runtimeStore.js';
import { scheduledTaskPrompt, TaskAgentRunner } from './taskAgentRuns.js';

function fixture(newWorktree = false) {
  const run: TaskAgentRunDelivery = {
    id: uuidv7(), taskId: uuidv7(), computerId: 'mac-mini', repoId: 'opencore/lucidity',
    workerId: uuidv7(), newWorktree, runAt: new Date(0).toISOString(), status: 'scheduled',
    title: 'Recheck desktop memory', description: 'Measure the signed-in renderer.',
  };
  const requests: CodeRequest[] = [];
  const actions: TaskAgentRunAction[] = [];
  let paused = false;
  let terminal: ReturnType<RuntimeStore['terminal']>;
  let workspaceReads = 0;
  const runner = new TaskAgentRunner({
    account: () => ({ apiKey: 'test', apiUrl: 'http://invalid.test' }),
    computerId: run.computerId,
    store: { command: id => requests.find(req => req.id === id) as ReturnType<RuntimeStore['command']>, terminal: () => terminal },
    workspaces: { editorWorkspace: () => {
      workspaceReads++;
      return { path: '/tmp/worktree', branch: 'feature/test', baseRef: undefined, baseSha: undefined, status: 'idle', revision: '0' };
    } },
    enabled: () => !paused, signal: new AbortController().signal,
    enqueue: request => { requests.push(request); },
    api: () => ({
      due: async () => [{ ...run }],
      act: async (_id, action) => {
        actions.push(action);
        run.status = action === 'queue' ? 'queued' : action === 'start' ? 'running' : action === 'complete' ? 'completed' : 'failed';
        return { ...run };
      },
    }),
  });
  return { runner, run, requests, actions, workspaceReads: () => workspaceReads,
    pause: (value: boolean) => { paused = value; },
    complete: () => { terminal = { type: 'done', seq: 1, at: 0 }; } };
}

test('queues once and uses the approved worktree and local queue receipt', async () => {
  const { runner, run, actions, requests, workspaceReads, complete } = fixture();
  await Promise.all([runner.tick(), runner.tick()]);
  await runner.tick();
  assert.equal(requests.length, 1);
  const request = requests[0]!;
  assert.equal(request.workerId, run.workerId);
  assert.equal(request.repoId, run.repoId);
  assert.equal(request.scheduledTaskId, run.taskId);
  await assert.rejects(runner.begin({ ...request, workerId: uuidv7() }), /local queue receipt/);
  await runner.begin(request);
  assert.equal(workspaceReads(), 1);
  complete();
  await runner.tick();
  assert.deepEqual(actions, ['queue', 'start', 'complete']);
});

test('paused work waits and a fresh run can proceed without an existing checkout', async () => {
  const { runner, requests, workspaceReads, pause } = fixture(true);
  pause(true);
  await runner.tick();
  assert.equal(requests.length, 0);
  pause(false);
  await runner.tick();
  await runner.begin(requests[0]!);
  assert.equal(workspaceReads(), 0);
});

test('an interrupted running receipt cannot dispatch a second Code turn', async () => {
  const { runner, requests, actions, run } = fixture();
  run.status = 'running';
  await runner.tick();
  assert.deepEqual(requests, []);
  assert.deepEqual(actions, ['fail']);
});

test('task snapshots with long escaped text fit the Code turn limit', () => {
  const { run } = fixture();
  const prompt = scheduledTaskPrompt({ ...run, description: '\n"'.repeat(10_000) });
  const saved = JSON.parse(prompt.split('\n\n')[1]!);
  assert.ok(prompt.length <= 8000);
  assert.equal(saved.taskId, run.taskId);
  assert.equal(saved.truncated, true);
});
