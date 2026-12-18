import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentExecutor, ExecutorRunInput } from '@lucidity/runtime';
import type { InvocationRouting, LucidInvocation, LucidInvocationContext } from '@lucidity/shared';
import { ProviderAccountStore } from '../providerAccounts/store.js';
import { RepositoryPolicy } from './repositoryPolicy.js';
import { RuntimeStore } from '../runtimeStore.js';
import { LaneQueue } from '../queue.js';
import { WorkAdmission } from '../updates/admission.js';
import { WorkspaceRegistry } from './workspaceRegistry.js';
import { checkedEvidence, LucidRepositoryWorker, routingCandidates, type RoutingInput } from './lucidRouting.js';

async function fixture(admission?: WorkAdmission) {
  const root = mkdtempSync(join(tmpdir(), 'lucid-routing-'));
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  const remote = join(root, 'remote'), repo = join(root, 'repo'), other = join(root, 'other');
  mkdirSync(remote); git(remote, 'init', '-q', '-b', 'main');
  git(remote, 'config', 'user.email', 'test@example.invalid'); git(remote, 'config', 'user.name', 'Test');
  writeFileSync(join(remote, 'README.md'), 'Repository for synthetic widget tests.');
  git(remote, 'add', 'README.md'); git(remote, 'commit', '-qm', 'initial');
  git(root, 'clone', remote, repo); git(root, 'clone', remote, other);
  let repos = [{ id: 'repo', path: repo }, { id: 'other', path: other }];
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  const workspaces = new WorkspaceRegistry(store, () => repos, join(root, 'workers'));
  store.set('repo-settings', 'repo', { copy: [], setup: 'echo ready > setup-marker' });
  const source = { kind: 'message' as const, conversationId: randomUUID(), messageId: randomUUID() };
  const invocation: LucidInvocation = { id: randomUUID(), source, invokerId: randomUUID(), replyId: randomUUID(), status: 'running', detail: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const context: LucidInvocationContext = { invocationId: invocation.id, source, instruction: '@lucid fix the widget in repo', invoker: { id: invocation.invokerId, name: 'Test', handle: null }, discussion: [{ id: randomUUID(), author: 'Other', kind: 'human', content: 'PRIVATE other-person text' }] };
  const candidates = await routingCandidates(repos);
  let routing: InvocationRouting = { computerId: randomUUID(), revision: 0, state: 'code', candidates, runs: [{ decisionId: randomUUID(), runId: randomUUID(), workerId: randomUUID(), repositoryId: 'repo', repositoryName: 'repo', metadataRevision: candidates[0]!.metadataRevision, state: 'selected' }] };
  const account = { apiUrl: 'https://synthetic.invalid', apiKey: 'test' }, controller = new AbortController();
  const inputs: ExecutorRunInput[] = [], stages: string[] = [];
  let current = true, streamCount = 0, lostCompletion = false;
  let verify = async (input: ExecutorRunInput) => {
    assert.equal(existsSync(join(input.cwd!, 'setup-marker')), false);
    assert.equal(input.permissionMode, 'plan'); assert.deepEqual(input.readTools, ['Read', 'Glob', 'Grep']);
    assert.equal(input.mcp, undefined); assert.ok(!input.userPrompt.includes('PRIVATE'));
    return { text: JSON.stringify({ verdict: 'match', repositoryId: 'repo', evidence: [{ path: 'README.md', quote: 'synthetic widget tests' }] }) };
  };
  let code = async (_input: ExecutorRunInput) => {};
  const executor: AgentExecutor = { name: 'test', run: async (input) => { inputs.push(input); return verify(input); },
    async *runStream(input) { streamCount++; await code(input); yield { type: 'done', text: 'Private code result' }; } };
  const client = { pending: async () => [invocation], act: async () => ({ invocation: { ...invocation }, context, routing: structuredClone(routing) }) };
  const input = (): RoutingInput => ({ account, client, id: invocation.id, claimToken: randomUUID(), claimed: { invocation, context, routing: structuredClone(routing) }, current: () => current && !controller.signal.aborted });
  const worker = (policy?: RepositoryPolicy) => new LucidRepositoryWorker({ policy, admission, store, workspaces, repos: () => repos, computerId: routing.computerId, executor, queue: new LaneQueue(), signal: controller.signal, heartbeatMs: 5,
    request: async (_account, _id, action, value) => {
      const body = value as Record<string, any>;
      if (action === 'progress') {
        if (body.revision !== routing.revision || invocation.status !== 'running') throw new Error('stale');
        stages.push(body.state); routing.runs.at(-1)!.state = body.state;
        if (['completed', 'failed'].includes(body.state)) invocation.status = body.state;
        if (body.state === 'completed' && lostCompletion) { lostCompletion = false; throw new Error('Lost response'); }
      }
      if (action === 'change') {
        stages.push('change'); routing.state = body.repositoryId ? 'choosing' : 'needs_repository'; routing.revision++;
        routing.requestedRepositoryId = body.repositoryId;
        assert.ok(!JSON.stringify(body).includes('synthetic widget tests'));
      }
      return { routing: structuredClone(routing) };
    },
  });
  return { root, repo, other, store, worker, input, inputs, stages, invocation, controller, account,
    get routing() { return routing; }, set routing(value) { routing = value; },
    get streamCount() { return streamCount; }, set repos(value: { id: string; path: string }[]) { repos = value; }, set current(value: boolean) { current = value; },
    set verify(value: typeof verify) { verify = value; }, set code(value: typeof code) { code = value; }, set lostCompletion(value: boolean) { lostCompletion = value; },
    close() { controller.abort(); store.close(); rmSync(root, { recursive: true, force: true }); },
  };
}

test('one verified worktree and private Code history survive duplicate delivery and lost completion', async () => {
  const f = await fixture();
  try {
    f.code = async (input) => { assert.equal(existsSync(join(input.cwd!, 'setup-marker')), true); assert.ok(!input.userPrompt.includes('PRIVATE')); };
    f.lostCompletion = true;
    const worker = f.worker(); await worker.handle(f.input()); await worker.handle(f.input()); await worker.drain();
    await f.worker().handle(f.input());
    assert.equal(f.inputs.length, 1); assert.equal(f.streamCount, 1);
    assert.deepEqual(f.stages, ['verifying', 'working', 'completed']);
    assert.equal(f.store.command(f.routing.runs[0]!.runId)?.kind, 'code');
    assert.equal(f.store.read(f.routing.runs[0]!.runId).frames.at(-1)?.text, 'Private code result');
  } finally { f.close(); }
});

test('an interrupted editing receipt never replays inference or worktree setup', async () => {
  const f = await fixture();
  try {
    const run = f.routing.runs[0]!;
    const bucket = `repository-runs:${createHash('sha256').update(JSON.stringify(f.account)).digest('hex')}`;
    f.store.set(bucket, run.runId, { phase: 'editing', request: { id: run.runId, repoId: 'repo', workerId: run.workerId, prompt: 'draft' } });
    const worker = f.worker(); await worker.handle(f.input()); await worker.drain();
    assert.equal(f.inputs.length, 0); assert.equal(f.streamCount, 0); assert.equal(f.invocation.status, 'failed');
    assert.equal(f.store.get<any>(bucket, run.runId).request.prompt, 'draft');
  } finally { f.close(); }
});

test('a grounded wrong-repository verdict corrects before setup or edits; uncertain evidence asks the owner', async () => {
  for (const grounded of [true, false]) {
    const f = await fixture();
    try {
      f.verify = async () => ({ text: JSON.stringify({ verdict: 'mismatch', repositoryId: 'other', evidence: [{ path: 'README.md', quote: grounded ? 'synthetic widget tests' : 'invented reference' }] }) });
      const worker = f.worker(); await worker.handle(f.input()); await worker.drain();
      assert.equal(f.streamCount, 0);
      assert.equal(f.routing.requestedRepositoryId, grounded ? 'other' : undefined);
      assert.equal(f.routing.state, grounded ? 'choosing' : 'needs_repository');
      assert.deepEqual(f.stages, ['verifying', 'change']);
    } finally { f.close(); }
  }
});

test('Stop, source invalidation, allowlist changes and account switches abort before execution', async () => {
  for (const change of ['stop', 'invalidated', 'allowlist', 'account']) {
    const f = await fixture();
    try {
      f.verify = async (input) => {
        if (change === 'stop') f.invocation.status = 'stopped';
        if (change === 'invalidated') f.invocation.status = 'invalidated';
        if (change === 'allowlist') f.repos = [];
        if (change === 'account') f.current = false;
        await new Promise<void>((resolve) => input.signal!.addEventListener('abort', () => resolve(), { once: true }));
        return { text: '{}' };
      };
      const worker = f.worker(); await worker.handle(f.input()); await worker.drain();
      assert.equal(f.streamCount, 0); assert.equal(f.inputs[0]!.signal!.aborted, true);
    } finally { f.close(); }
  }
});

test('a changed routing revision aborts and waits for the old provider to settle', async () => {
  const f = await fixture();
  try {
    let release!: () => void, ready!: () => void;
    const started = new Promise<void>((resolve) => { ready = resolve; });
    f.code = async (input) => {
      ready(); await new Promise<void>((resolve) => { release = resolve; });
      assert.equal(input.signal!.aborted, true);
    };
    const worker = f.worker(); await worker.handle(f.input()); await started;
    f.routing.revision++;
    await new Promise((resolve) => setTimeout(resolve, 25));
    await worker.handle(f.input()); assert.equal(f.streamCount, 1);
    release(); await worker.drain();
    assert.equal(f.streamCount, 1);
  } finally { f.close(); }
});

test('repository evidence rejects escapes, symlinks and fabricated snippets', async () => {
  const f = await fixture();
  try {
    writeFileSync(join(f.root, 'secret'), 'private secret value'); symlinkSync(join(f.root, 'secret'), join(f.repo, 'link'));
    assert.deepEqual(await checkedEvidence(f.repo, { verdict: 'match', repositoryId: 'repo', evidence: [
      { path: '../secret', quote: 'private secret' }, { path: 'link', quote: 'private secret' }, { path: 'README.md', quote: 'invented evidence' },
    ] }), []);
    const before = await routingCandidates([{ id: 'repo', path: f.repo }]);
    const after = await routingCandidates([{ id: 'repo', path: f.other }]);
    assert.notEqual(before[0]!.metadataRevision, after[0]!.metadataRevision);
  } finally { f.close(); }
});

test('alternative repository context excludes README links outside its root', async () => {
  const f = await fixture();
  try {
    const outside = join(f.root, 'private-reference');
    writeFileSync(outside, 'OUTSIDE_REPOSITORY_PRIVATE_CONTENT');
    rmSync(join(f.other, 'README.md'));
    symlinkSync(outside, join(f.other, 'README.md'));
    writeFileSync(join(f.other, 'README'), 'Safe alternative repository reference.');
    const worker = f.worker();
    await worker.handle(f.input());
    await worker.drain();
    assert.equal(f.inputs.length, 1);
    assert.ok(!f.inputs[0]!.userPrompt.includes('OUTSIDE_REPOSITORY_PRIVATE_CONTENT'));
    assert.ok(f.inputs[0]!.userPrompt.includes('Safe alternative repository reference.'));
  } finally { f.close(); }
});


test('detached repository work remains in the update drain after routing returns', async () => {
  const admission = new WorkAdmission(), f = await fixture(admission);
  let finish!: () => void, started!: () => void;
  const completion = new Promise<void>((resolve) => { finish = resolve; });
  const running = new Promise<void>((resolve) => { started = resolve; });
  const worker = f.worker();
  try {
    await assert.rejects(worker.handle(f.input()), /paused/);
    assert.equal(f.inputs.length, 0);
    admission.resume();
    f.code = async (input) => { started(); await completion; assert.equal(input.signal?.aborted, false); };
    await worker.handle(f.input());
    await running;
    let drained = false;
    const drain = admission.pause().then(() => { drained = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(drained, false);
    finish();
    await drain;
    await worker.drain();
    assert.equal(f.invocation.status, 'completed');
    assert.deepEqual(f.stages, ['verifying', 'working', 'completed']);
  } finally { finish(); await worker.drain(); f.close(); }
});

test('exclusive routing omits other repositories and rejects a repointed checkout before editing', async () => {
  const f = await fixture();
  try {
    const policy = new RepositoryPolicy(new ProviderAccountStore(join(f.root, 'accounts')));
    let origin = 'github.com/work/app';
    policy.active = () => true;
    policy.origin = () => origin;
    f.verify = async input => {
      origin = 'github.com/other/app';
      return { text: JSON.stringify({ verdict: 'match', repositoryId: 'repo', evidence: [{ path: 'README.md', quote: 'synthetic widget tests' }] }) };
    };
    const worker = f.worker(policy);
    await worker.handle(f.input());
    await worker.drain();
    assert.deepEqual(JSON.parse(f.inputs[0]!.userPrompt).alternatives, []);
    assert.equal(f.streamCount, 0);
    assert.equal(f.stages.at(-1), 'failed');
  } finally { f.close(); }
});
