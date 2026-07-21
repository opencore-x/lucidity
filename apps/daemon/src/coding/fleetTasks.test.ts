import test from 'node:test';
import assert from 'node:assert/strict';
import type { FleetPlan } from '@lucidity/shared';
import {
  createFleetTasks,
  syncWorkerStatus,
  workerStatusToTaskStatus,
} from './fleetTasks.js';

const IDS = [
  '019f861a-7dd6-74b0-9a46-15271385fc0f',
  '019f861a-91af-7fa8-97bd-a23dafd6513f',
];

function plan(): FleetPlan {
  return {
    goal: 'ship dark mode',
    workers: [
      { workerId: IDS[1]!, title: 'screens', brief: 'wire toggle', ownedPaths: ['src/screens'], mergeOrder: 2 },
      { workerId: IDS[0]!, title: 'theme hook', brief: 'add provider', ownedPaths: ['src/theme.ts'], mergeOrder: 1 },
    ],
  };
}

type Call = { endpoint: string; method: string; body: any };

function fakeApi(opts: { failWorkerId?: string } = {}) {
  const calls: Call[] = [];
  const api = {
    async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
      const body = options.body ? JSON.parse(String(options.body)) : undefined;
      calls.push({ endpoint, method: String(options.method ?? 'GET'), body });
      if (opts.failWorkerId && body?.id === opts.failWorkerId) {
        throw new Error('boom');
      }
      // The parent POST has no id in its body → mint one; everything else echoes.
      if (endpoint === '/api/tasks' && options.method === 'POST' && !body?.id) {
        return { id: 'parent-1' } as T;
      }
      return { id: body?.id ?? 'x' } as T;
    },
  };
  return { api, calls };
}

test('createFleetTasks: parent first, then subtasks in merge order with stable ids', async () => {
  const { api, calls } = fakeApi();
  const { parentTaskId } = await createFleetTasks(api, plan(), { projectId: 'proj-1' });
  assert.equal(parentTaskId, 'parent-1');

  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 3, 'one parent + two subtasks');

  // Parent goal.
  assert.equal(posts[0]!.body.title, 'ship dark mode');
  assert.equal(posts[0]!.body.projectId, 'proj-1');
  assert.equal(posts[0]!.body.id, undefined, 'server mints the parent id');

  // Subtasks come in merge order (theme hook mergeOrder 1 before screens 2), id = workerId.
  assert.equal(posts[1]!.body.title, 'theme hook');
  assert.equal(posts[1]!.body.id, IDS[0]);
  assert.equal(posts[1]!.body.parentTaskId, 'parent-1');
  assert.equal(posts[1]!.body.priority, 1);
  assert.match(posts[1]!.body.description, /add provider/);
  assert.match(posts[1]!.body.description, /Owned: src\/theme\.ts/);

  assert.equal(posts[2]!.body.title, 'screens');
  assert.equal(posts[2]!.body.priority, 2);
});

test('createFleetTasks: a failing subtask is skipped, not fatal', async () => {
  const { api, calls } = fakeApi({ failWorkerId: IDS[1] });
  const { parentTaskId } = await createFleetTasks(api, plan());
  assert.equal(parentTaskId, 'parent-1', 'parent + surviving subtask still created');
  // All three POSTs were attempted; the failing one just didn't take.
  assert.equal(calls.filter((c) => c.method === 'POST').length, 3);
});

test('syncWorkerStatus: PATCHes the mapped status and swallows errors', async () => {
  const { api, calls } = fakeApi();
  await syncWorkerStatus(api, IDS[0]!, 'working');
  const patch = calls.find((c) => c.method === 'PATCH');
  assert.equal(patch!.endpoint, `/api/tasks/${IDS[0]}`);
  assert.equal(patch!.body.status, 'in_progress');

  // A throwing API must not reject the caller.
  const throwing = { request: async () => { throw new Error('down'); } };
  await assert.doesNotReject(() => syncWorkerStatus(throwing, IDS[0]!, 'merged'));
});

test('workerStatusToTaskStatus mapping', () => {
  assert.equal(workerStatusToTaskStatus('queued'), 'pending');
  assert.equal(workerStatusToTaskStatus('working'), 'in_progress');
  assert.equal(workerStatusToTaskStatus('review'), 'in_progress');
  assert.equal(workerStatusToTaskStatus('merged'), 'completed');
  assert.equal(workerStatusToTaskStatus('blocked'), 'blocked');
  assert.equal(workerStatusToTaskStatus('failed'), 'blocked');
});
