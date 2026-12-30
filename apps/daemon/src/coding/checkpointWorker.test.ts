import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createChatServer } from '../chat/server.js';
import type { DaemonConfig } from '../config.js';
import { WorkAdmission } from '../updates/admission.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { HarnessRequestSchema } from '@lucidity/shared';
import { RuntimeStore, conversationKey } from '../runtimeStore.js';
import { AgentMessages } from './agentMessages.js';
import { WorkspaceRegistry } from './workspaceRegistry.js';
import { checkpointWorker } from './checkpointWorker.js';

function fixture(t: TestContext, { legacyAssignment = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'checkpoint-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
  git('init', '-q', '-b', 'feature');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.org', 'commit', '-qm', 'Fixture', '--allow-empty');
  const store = new RuntimeStore(join(root, 'test.sqlite'));
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const repoId = 'one/app', workerId = uuidv7(), taskId = uuidv7(), projectId = uuidv7();
  const workspaces = new WorkspaceRegistry(store, () => [{ id: repoId, path: root }]);
  const agents = new AgentMessages({ workspaces, store, account: () => 'fixture', allowInPlace: () => true, enqueue: () => assert.fail() });
  const turn = { kind: 'code', id: uuidv7(), mode: 'in-place', repoId, prompt: 'Coordinate' };
  store.accept(HarnessRequestSchema.parse(turn));
  const parent = conversationKey(turn);
  const target = conversationKey({ kind: 'code', repoId, workerId });
  const worker = { repoId, workerId, title: 'Worker', path: root, conversationId: target, state: 'ready',
    updatedAt: new Date().toISOString(), branch: 'feature' };
  store.set('workers', workerId, worker);
  store.set('agent-current-turn', parent, turn.id);
  const source = workspaces.agentConversations().find(agent => agent.conversationId === parent)!;
  const sourceId = agents.sourceFor(turn)!;
  const assign = (finish = true, context: { taskId?: string; projectId?: string } = { taskId, projectId }, legacy = false) => {
    const id = uuidv7();
    store.accept(HarnessRequestSchema.parse({ kind: 'code', repoId, workerId, mode: 'worktree', id, prompt: 'Private prompt',
      senderKind: 'agent', agentMessage: { sourceId, targetId: agents.sourceFor(worker)!, message: 'Work', context,
        ...(!legacy ? { dispatch: { at: new Date().toISOString(), delivery: 'turn',
          source: { title: source.title, conversationId: parent, revision: source.revision, scope: { repoId, mode: source.mode } },
          target: { title: worker.title, conversationId: target, revision: '0' }, resolved: null } } : {}),
      } }));
    if (finish) store.append(id, { type: 'done', text: 'Private reply' });
  };
  // A legacy handoff is already accepted by the time the Worker has an ownership check.
  if (legacyAssignment) assign(true, { taskId, projectId }, true);
  workspaces.orchestration.assign(worker, false, { revision: source.revision });
  if (!legacyAssignment) assign();
  const input = { action: 'checkpoint', workerId, sourceId, repoId, taskId, context: 'feature needs tests. Resume with the fixture.' };
  const operations = () => workspaces.toolRecords().operations;
  const calls: string[] = [];
  const comments = new Map<string, unknown>();
  const task = { id: taskId, projectId, status: 'blocked' };
  const hooks = { read: (value: unknown) => value, post: (value: unknown) => value, busy: false };
  const activity = { hasRunning: () => hooks.busy };
  const userId = uuidv7();
  const deps = { store, workspaces, agents, signal: new AbortController().signal, checkAccount() {},
    editor: { terminals: activity, shell: activity }, api: {
      async request<T>(path: string, options?: RequestInit) {
        assert.deepEqual(operations(), []);
        calls.push(path);
        if (path === '/api/tasks/' + taskId) return task as T;
        if (options?.method === 'POST') {
          const body = JSON.parse(String(options.body));
          assert.equal(path, '/api/tasks/' + taskId + '/comments');
          const comment = { ...body, taskId, userId };
          if (comments.has(body.id)) assert.deepEqual(comments.get(body.id), comment);
          comments.set(body.id, comment);
          return hooks.post(comment) as T;
        }
        return hooks.read(comments.get(path.split('/').at(-1)!)) as T;
      },
    } };
  return { root, input, store, turn, parent, target, worker, task, assign, hooks, calls, comments, operations, git, deps,
    run: (changes = {}) => checkpointWorker({ ...input, ...changes }, deps) };
}

test('only a verified comment precedes a non-force archive receipt, including lost-response retries', async t => {
  const f = fixture(t);
  f.store.set('provider-runs', f.turn.id, { requestId: f.turn.id, provider: 'codex' });
  f.hooks.post = () => { throw Error('response lost'); };
  await assert.rejects(f.run(), /could not be confirmed/);
  assert.deepEqual(f.operations(), []);
  f.hooks.post = value => value;
  const result = await f.run();
  assert.equal(f.comments.size, 1);
  assert.doesNotMatch(JSON.stringify([...f.comments.values()]), /Private/);
  assert.equal((f.comments.get(result.commentId) as { agentProvider: string }).agentProvider, 'codex');
  assert.equal(f.calls.at(-2), '/api/tasks/' + f.input.taskId + '/comments/' + result.commentId);
  assert.equal(result.operation.action, 'archive');
  assert.equal(result.operation.state, 'waiting');
  assert.equal(f.store.get<{ force: boolean }>('worktree-operations', result.operation.id)?.force, false);
  assert.equal((await f.run()).operation.id, result.operation.id);
  assert.equal(f.calls.length, 6);
  assert.equal(f.operations().length, 1);
});

test('an accepted legacy assignment without dispatch metadata can still be checkpointed', async t => {
  const f = fixture(t, { legacyAssignment: true });
  assert.equal((await f.run()).operation.state, 'waiting');
  assert.equal(f.comments.size, 1);
});

test('rejects mismatched identity, assignment, task, role, busy editor and queued work before task access', async t => {
  const f = fixture(t);
  for (const change of [{ repoId: 'other' }, { workerId: uuidv7() }, { sourceId: 'a'.repeat(64) },
    { taskId: uuidv7() }, { force: true }, { context: ' ' }]) await assert.rejects(f.run(change));
  f.store.set('code-orchestration', f.parent, { mode: 'direct' });
  await assert.rejects(f.run());
  f.store.set('code-orchestration', f.parent, { mode: 'orchestrator' });
  f.store.set('workers', 'duplicate', f.worker);
  await assert.rejects(f.run());
  f.store.delete('workers', 'duplicate');
  f.hooks.busy = true;
  await assert.rejects(f.run());
  f.hooks.busy = false;
  f.assign(true, {});
  await assert.rejects(f.run(), /assignment/);
  f.assign(false);
  await assert.rejects(f.run());
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.operations(), []);
});

test('a closed or wrong-project task, or failed comment verification, keeps the worktree', async t => {
  const f = fixture(t);
  f.assign(true, { taskId: f.input.taskId });
  await assert.rejects(f.run(), /open task/);
  f.assign();
  f.task.status = 'completed';
  await assert.rejects(f.run(), /open task/);
  f.task.status = 'pending';
  const projectId = f.task.projectId;
  f.task.projectId = uuidv7();
  await assert.rejects(f.run(), /open task/);
  assert.equal(f.comments.size, 0);
  f.task.projectId = projectId;
  for (const change of [{ content: 'changed' }, { id: uuidv7() }, { taskId: uuidv7() }, { userId: uuidv7() }]) {
    f.hooks.read = value => ({ ...Object(value), ...change });
    await assert.rejects(f.run(), /verify/);
  }
  assert.equal(f.comments.size, 1);
  assert.deepEqual(f.operations(), []);
});

for (const change of ['queued', 'finished', 'role', 'turn', 'branch', 'account', 'project']) {
  test('no lifecycle request when read-back races a change to ' + change, async t => {
    const f = fixture(t);
    f.hooks.read = value => {
      if (change === 'project') f.task.projectId = uuidv7();
      else if (change === 'role') f.store.set('code-orchestration', f.target, { mode: 'direct' });
      else if (change === 'turn') f.store.append(f.turn.id, { type: 'done' });
      else if (change === 'branch') f.git('switch', '-qc', 'other');
      else if (change === 'account') f.deps.checkAccount = () => { throw Error('Changed account'); };
      else f.assign(change === 'finished');
      return value;
    };
    await assert.rejects(f.run());
    assert.equal(f.comments.size, 1);
    assert.deepEqual(f.operations(), []);
  });
}

test('checkpoint HTTP uses the paired agent route, admission gate and configured task API', async t => {
  const f = fixture(t);
  const api = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer fixture');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const answer = await f.deps.api.request(req.url!, { method: req.method, body: Buffer.concat(chunks).toString() });
    res.end(JSON.stringify(answer));
  });
  api.listen(0, '127.0.0.1'); await once(api, 'listening');
  const apiUrl = 'http://127.0.0.1:' + (api.address() as AddressInfo).port;
  const admission = new WorkAdmission();
  const server = createChatServer({ token: 'local', admission,
    config: { apiUrl, apiKey: 'fixture', vaultPath: f.root } as DaemonConfig,
    executor: { name: 'unused', run: async () => assert.fail() },
    agents: f.deps.agents, workspaces: f.deps.workspaces, checkpoint: { store: f.store, editor: f.deps.editor } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); api.closeAllConnections(); api.close(); });
  const paired = createHash('sha256').update(apiUrl + '\nfixture').digest('hex');
  const send = (account = paired) => fetch('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/agents', {
    method: 'POST', headers: { Authorization: 'Bearer local', 'X-Lucidity-Account': account }, body: JSON.stringify(f.input) });
  assert.equal((await send('other')).status, 403);
  assert.equal((await send()).status, 400);
  assert.deepEqual(f.calls, []);
  admission.resume();
  const response = await send();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).operation.state, 'waiting');
  assert.equal(f.comments.size, 1);
});
