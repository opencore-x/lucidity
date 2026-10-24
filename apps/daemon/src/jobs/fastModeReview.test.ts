import assert from 'node:assert/strict';
import test from 'node:test';
import { keyOf, parseReview, runFastModeReview, TASK_PREFIX, type FastModeReviewState } from './fastModeReview.js';

const at = (minute: number) => `2026-09-26T10:${String(minute).padStart(2, '0')}:00.000Z`;
const event = (n: number, outcome = 'done', extra: Record<string, unknown> = {}) => ({
  id: `01a0dd00-0000-7000-8000-${String(n).padStart(12, '0')}`,
  mode: 'fast', heard: `sentence ${n}`, handledBy: 'phone', did: 'open', reply: null, ms: 40, screen: 'project',
  outcome, detail: null, createdAt: at(n), turnId: `01a0dd00-0000-7000-9000-${String(n).padStart(12, '0')}`, step: 0, ...extra,
});

function fakes(events: unknown[], reply: string, filed: unknown[] = [], filterWindow = false) {
  const requests: { endpoint: string; method: string; body?: Record<string, unknown> }[] = [];
  const api = {
    async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
      const method = options.method ?? 'GET';
      requests.push({ endpoint, method, body: options.body ? JSON.parse(String(options.body)) : undefined });
      if (endpoint === '/api/repository-routing/review') return { created: 1, updated: 0 } as T;
      if (endpoint.startsWith('/api/command-events')) {
        const since = new URL(endpoint, 'http://localhost').searchParams.get('updated_since');
        const rows = filterWindow && since ? events.filter((event) => {
          const row = event as { createdAt: string; updatedAt?: string };
          return Date.parse(row.updatedAt ?? row.createdAt) >= Date.parse(since);
        }) : events;
        return { events: rows } as T;
      }
      if (endpoint === '/api/projects') return [{ id: 'p-lucidity', name: 'Lucidity' }, { id: 'p-other', name: 'Other' }] as T;
      if (endpoint.startsWith('/api/tasks?')) return { tasks: filed } as T;
      if (endpoint === '/api/tasks' && method === 'POST') return { id: `t-${requests.length}` } as T;
      return {} as T;
    },
  };
  const inputs: { userPrompt: string; cwd?: string; permissionMode?: string; readTools?: string[] }[] = [];
  const executor = {
    async run(input: { userPrompt: string }) {
      inputs.push(input);
      return { text: reply, costUsd: 0.2 };
    },
  };
  let saved: ReturnType<FastModeReviewState['load']> = { since: null, keys: {} };
  const state: FastModeReviewState = { load: () => saved, save: (s) => { saved = s; } };
  return { api, executor, state, requests, inputs, saved: () => saved };
}

const reply = JSON.stringify({
  summary: 'Two things to change.',
  proposals: [
    { key: 'ordinal-mile', title: 'Read "second mile" as a milestone', evidence: ['"Open second Mile" at 03:18 went to Jev, 4091ms'], change: 'Add mile to ORDINAL in commandLocal.ts', risk: 'None worth naming' },
    { key: 'Stale Recent Tasks!', title: 'Expire recently touched tasks', evidence: ['"Open the first one" at 06:07 offered a task from 03:15'], change: 'Timestamp recent entries', risk: 'Too short loses "it"' },
  ],
});

test('a quiet stretch costs no model call and keeps its place for the next check', async () => {
  const f = fakes([event(1), event(2, 'unclear')], reply);
  const result = await runFastModeReview({ ...f, repoRoot: null, now: () => new Date(at(30)) });
  assert.match(result.text, /Waiting for more: 2 sentence\(s\) and 1 problem\(s\)/);
  assert.equal(f.inputs.length, 0);
  assert.equal(f.saved().since, '2026-09-25T10:30:00.000Z', 'the initial window is retained without skipping its rows');
});

test('enough sentences: proposals become tasks in Lucidity, and the repository is read only', async () => {
  const f = fakes(Array.from({ length: 15 }, (_, i) => event(i + 1)), reply);
  const result = await runFastModeReview({ ...f, repoRoot: '/repo', now: () => new Date(at(40)) });
  assert.equal(f.inputs[0]!.cwd, '/repo');
  assert.equal(f.inputs[0]!.permissionMode, 'plan');
  assert.deepEqual(f.inputs[0]!.readTools, ['Read', 'Glob', 'Grep']);
  assert.match(f.inputs[0]!.userPrompt, /15 rows from 15 sentences/);
  const created = f.requests.filter((r) => r.endpoint === '/api/tasks' && r.method === 'POST');
  assert.deepEqual(created.map((r) => r.body!.title), [`${TASK_PREFIX}Read "second mile" as a milestone`, `${TASK_PREFIX}Expire recently touched tasks`]);
  assert.equal(created[0]!.body!.projectId, 'p-lucidity');
  assert.match(String(created[0]!.body!.description), /"Open second Mile" at 03:18/);
  assert.equal(keyOf(String(created[1]!.body!.description)), 'stale-recent-tasks', 'keys are made stable');
  assert.equal(f.saved().since, '2026-09-26T10:15:00.001Z');
  assert.deepEqual(Object.keys(f.saved().keys), ['ordinal-mile', 'stale-recent-tasks']);
  assert.match(result.text, /Filed 2 task\(s\) in Lucidity/);
});

test('three problems are enough on their own, and an open issue gets the new evidence as a comment', async () => {
  const filed = [{ id: 'open-1', title: `${TASK_PREFIX}Read "second mile" as a milestone`, description: 'Review key: `ordinal-mile`' }];
  const f = fakes([event(1, 'unclear'), event(2, 'failed'), event(3, 'undone')], reply, filed);
  const result = await runFastModeReview({ ...f, repoRoot: null });
  assert.match(f.inputs[0]!.userPrompt, /"key":"ordinal-mile"/, 'the model is shown the open issue');
  const writes = f.requests.filter((r) => r.method === 'POST').map((r) => r.endpoint);
  assert.deepEqual(writes, ['/api/tasks/open-1/comments', '/api/tasks']);
  assert.match(result.text, /Added new evidence to 1 open task/);
});

test('issues filed under the old name receive evidence without creating duplicate tasks', async () => {
  const filed = [{ id: 'legacy-1', title: 'Fast mode: Read "second mile" as a milestone', description: 'Review key: `ordinal-mile`' }];
  const f = fakes([event(1, 'unclear'), event(2, 'failed'), event(3, 'undone')], reply, filed);
  await runFastModeReview({ ...f, repoRoot: null });
  const writes = f.requests.filter((r) => r.method === 'POST');
  assert.deepEqual(writes.map((r) => r.endpoint), ['/api/tasks/legacy-1/comments', '/api/tasks']);
  assert.equal(writes[1]!.body!.title, 'Fast AI: Expire recently touched tasks');
});

test('an unreadable reply files nothing and reviews the same sentences next time', async () => {
  const f = fakes(Array.from({ length: 15 }, (_, i) => event(i + 1)), 'I could not do that.');
  const result = await runFastModeReview({ ...f, repoRoot: null });
  assert.match(result.text, /reviewed again next time/);
  assert.equal(f.requests.filter((r) => r.method === 'POST').length, 0);
  assert.equal(f.saved().since, null);
});

test('the reply is read defensively', () => {
  assert.equal(parseReview('no json here'), null);
  assert.deepEqual(parseReview('{"summary":"ok","proposals":[{"title":"no key"},{"key":"a","title":"A"}]}')?.proposals.map((p) => p.key), ['a']);
});

test('a small sample is reviewed the next day without treating a transfer as a failure', async () => {
  const f = fakes([event(1, 'handed_to_chat')], '{"summary":"No change needed.","proposals":[]}', [], true);
  const early = await runFastModeReview({ ...f, repoRoot: null, now: () => new Date(at(30)) });
  assert.match(early.text, /1 sentence\(s\) and 0 problem\(s\)/);
  await runFastModeReview({ ...f, repoRoot: null, now: () => new Date('2026-09-27T10:02:00Z') });
  assert.equal(f.inputs.length, 1);
});

test('late agent results are read by update time and can trigger a review without new Fast sentences', async () => {
  const rows = [1, 2, 3].map((n) => event(n, 'failed', {
    mode: 'chat', rule: 'handoff:auto:v1', handledBy: 'lucid', updatedAt: at(20 + n),
  }));
  const f = fakes(rows, '{"summary":"Computer unavailable.","proposals":[]}');
  await runFastModeReview({ ...f, repoRoot: null, now: () => new Date(at(30)) });
  assert.match(f.requests[0]!.endpoint, /updated_since=/);
  assert.equal(f.inputs.length, 1);
  assert.equal(f.saved().since, '2026-09-26T10:23:00.001Z');
});


test('repository failures use the durable API review even when voice activity is quiet', async () => {
  const f = fakes([], reply);
  const result = await runFastModeReview({ ...f, repoRoot: null, computerId: 'paired-computer', now: () => new Date(at(30)) });
  assert.equal(f.requests[0]!.endpoint, '/api/repository-routing/review');
  assert.deepEqual(f.requests[0]!.body, { computerId: 'paired-computer' });
  assert.match(result.text, /Repository review: 1 task/);
  assert.equal(f.inputs.length, 0);
  assert.equal(f.requests.filter((request) => request.endpoint === '/api/tasks').length, 0);
});


test('an older or unavailable routing API does not block the existing Fast AI review', async () => {
  const f = fakes([], reply);
  const api = { request: async <T>(endpoint: string, options?: RequestInit): Promise<T> => {
    if (endpoint === '/api/repository-routing/review') throw new Error('unavailable');
    return f.api.request<T>(endpoint, options);
  } };
  const result = await runFastModeReview({ ...f, api, repoRoot: null, computerId: 'paired-computer', now: () => new Date(at(30)) });
  assert.match(result.text, /Repository review is waiting/);
  assert.ok(f.requests.some((request) => request.endpoint.startsWith('/api/command-events')));
});
