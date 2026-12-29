import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { uuidv7 } from 'uuidv7';
import type { HarnessRequest } from '@lucidity/shared';
import { conversationKey, RuntimeStore } from '../runtimeStore.js';
import { CodeOrchestration } from './orchestration.js';

const repoId = 'one/app';
type CodeRequest = Extract<HarnessRequest, { kind: 'code' }>;
const key = (workerId?: string, repo = repoId) =>
  conversationKey({ kind: 'code', repoId: repo, workerId, mode: workerId ? 'worktree' : 'in-place' });

/** Two Orchestrator worktrees, one Worker under the first, and the real admission hook. */
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-takeover-'));
  let store!: RuntimeStore, orchestration!: CodeOrchestration;
  const published: string[] = [];
  const open = () => {
    store = new RuntimeStore(join(root, 'runtime.sqlite'));
    orchestration = new CodeOrchestration(store);
    store.onCodeAdmission = request => orchestration.admit(request) ? () => { published.push(request.id); } : undefined;
  };
  open();
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const workspace = (repo = repoId) => {
    const workerId = uuidv7();
    store.set('workers', workerId, { workerId, repoId: repo, state: 'ready' });
    return workerId;
  };
  const orchestrator = (repo = repoId) => {
    const workerId = workspace(repo);
    orchestration.assign({ repoId: repo, workerId }, false);
    return workerId;
  };
  const first = orchestrator(), second = orchestrator(), worker = workspace();
  orchestration.assign({ repoId, workerId: worker }, false, { workerId: first, revision: '0' });
  const job = (from: string | undefined, to = worker, options: { takeover?: boolean; repo?: string; revision?: string } = {}) => {
    const repo = options.repo ?? repoId;
    return { id: uuidv7(), kind: 'code', repoId, workerId: to, mode: 'worktree', senderKind: 'agent', prompt: 'Job', stream: true,
      agentMessage: { sourceId: 'a'.repeat(64), targetId: 'b'.repeat(64), message: 'Job', assign: true,
        dispatch: { at: new Date().toISOString(), delivery: 'turn', ...(options.takeover === false ? {} : { takeover: true }),
          source: { title: 'Sender', conversationId: key(from, repo), revision: options.revision ?? '0',
            scope: { repoId: repo, ...(from ? { workerId: from } : {}), mode: from ? 'worktree' : 'in-place' } },
          target: { title: 'Worker', conversationId: key(to), revision: '0' }, resolved: null } } } as CodeRequest;
  };
  const finish = (request: CodeRequest) => {
    store.append(request.id, { type: 'done', requestId: request.id, text: 'Done' });
  };
  const delivered = (request: CodeRequest) => { store.delete('pending-agent-completion', request.id); };
  const send = (request: CodeRequest) => { store.accept(request); return request; };
  const refuse = (request: CodeRequest, reason: RegExp) => {
    assert.throws(() => send(request), reason);
    assert.equal(store.command(request.id), undefined);
    assert.equal(store.get('pending-agent-completion', request.id), undefined);
  };
  const parent = (to = worker) => orchestration.view({ repoId, workerId: to }).parentWorkerId;
  return { first, second, worker, workspace, orchestrator, job, send, refuse, finish, delivered, parent, published,
    store: () => store, orchestration: () => orchestration, restart: () => { store.close(); open(); } };
}

test('an assignment moves an idle worker, and only an assignment does', t => {
  const f = setup(t);
  f.refuse(f.job(f.second, f.worker, { takeover: false }), /belongs to/);
  assert.equal(f.parent(), f.first);
  const job = f.send(f.job(f.second));
  assert.equal(f.parent(), f.second);
  assert.deepEqual(f.published, [job.id]);
  const owns = (workerId: string) => f.orchestration().ownsWorker({ repoId, workerId, revision: '0' }, f.worker);
  assert.ok(owns(f.second));
  assert.ok(!owns(f.first));
  assert.ok(f.orchestration().isParentHandoff(job));
});

test('a worker with a turn, a reply or a review left for its parent stays', t => {
  const f = setup(t);
  const owed = f.send(f.job(f.first));
  f.refuse(f.job(f.second), /current and queued turns/);
  assert.equal(f.parent(), f.first, 'running for its parent');
  f.finish(owed);
  for (let index = 0; index < 21; index++) {
    f.finish(f.send({ id: uuidv7(), kind: 'code', repoId, workerId: f.worker, mode: 'worktree',
      senderKind: 'human', prompt: 'Human follow-up' }));
  }
  f.refuse(f.job(f.second), /receive and review/);
  assert.equal(f.parent(), f.first, 'the reply has not reached the parent');
  const review = { id: uuidv7(), kind: 'code', repoId, workerId: f.first, mode: 'worktree', senderKind: 'agent',
    agentContinuationOf: owed.id, prompt: 'Reply', stream: true } as CodeRequest;
  f.store().set(`agent-completions:${'a'.repeat(64)}`, owed.id, { id: uuidv7(), handoffId: owed.id, continuationId: review.id });
  f.send(review);
  f.delivered(owed);
  f.refuse(f.job(f.second), /receive and review/);
  assert.equal(f.parent(), f.first, 'the parent is still reviewing');
  f.finish(review);
  f.send(f.job(f.second));
  assert.equal(f.parent(), f.second);
});

test('a retry or replay after a restart neither moves a worker twice nor moves it back', t => {
  const f = setup(t);
  const original = f.send(f.job(f.first));
  f.finish(original); f.delivered(original);
  const takeover = f.send(f.job(f.second));
  f.restart();
  assert.equal(f.parent(), f.second, 'admitted, not yet run');
  f.send(takeover);
  f.send(original);
  assert.equal(f.parent(), f.second);
  assert.deepEqual(f.published, [takeover.id]);
  f.finish(takeover); f.delivered(takeover);
  const back = f.send(f.job(f.first));
  assert.equal(f.parent(), f.first);
  f.finish(back); f.delivered(back);
  f.send(takeover);
  assert.equal(f.parent(), f.first, 'an old request ID cannot take the worker again');
});

test('a failure after changing the parent rolls back the transfer and its queue entry', t => {
  const f = setup(t);
  const store = f.store();
  const admit = store.onCodeAdmission!;
  const job = f.job(f.second);
  store.onCodeAdmission = request => {
    admit(request);
    assert.equal(f.parent(), f.second);
    throw new Error('Simulated failure while saving admission');
  };
  const entry = { request: job, state: 'queued' };
  assert.throws(() => store.accept(job, entry), /Simulated failure/);
  assert.equal(f.parent(), f.first);
  assert.equal(store.command(job.id), undefined);
  assert.equal(store.get('queue', job.id), undefined);
  assert.deepEqual(f.published, []);

  store.onCodeAdmission = admit;
  assert.equal(store.accept(job, entry).duplicate, false);
  assert.equal(f.parent(), f.second);
  assert.ok(store.get('queue', job.id));
  assert.deepEqual(f.published, [job.id]);
});

test('only a current Orchestrator of the same repository can take a worker over', t => {
  const f = setup(t);
  const role = (workerId: string) => f.store().get('code-orchestration', key(workerId));
  const before = role(f.worker);
  const sibling = f.workspace();
  f.orchestration().assign({ repoId, workerId: sibling }, false, { workerId: f.first, revision: '0' });
  const direct = f.workspace();
  f.orchestration().select({ repoId, workerId: direct }, 'direct');
  const archived = f.orchestrator();
  f.store().set('workers', archived, { workerId: archived, repoId, state: 'archived' });
  f.store().set('code-orchestration', key(), { mode: 'orchestrator' });
  f.store().set('checkout-conversations', key(), { revision: '1' });
  const elsewhere = f.orchestrator('two/app');
  for (const [name, request] of [
    ['a worker', f.job(sibling)], ['a direct conversation', f.job(direct)], ['an archived Orchestrator', f.job(archived)],
    ['a cleared Main', f.job(undefined)], ['another repository', f.job(elsewhere, f.worker, { repo: 'two/app' })],
  ] as const) {
    f.refuse(request, /Nothing was queued/);
    assert.deepEqual(role(f.worker), before, name);
  }
  f.send(f.job(undefined, f.worker, { revision: '1' }));
  assert.equal(f.orchestration().view({ repoId, workerId: f.worker }).mode, 'worker');
  assert.notDeepEqual(role(f.worker), before, 'the current Main conversation can');
});

test('Orchestrators and conversations without a parent are never adopted', t => {
  const f = setup(t);
  const mode = (workerId: string) => f.orchestration().view({ repoId, workerId });
  const direct = f.workspace();
  f.orchestration().select({ repoId, workerId: direct }, 'direct');
  const manual = f.workspace();
  f.send({ id: uuidv7(), kind: 'code', repoId, workerId: manual, mode: 'worktree', prompt: 'Mine', stream: true } as CodeRequest);
  const retired = f.orchestrator(), orphan = f.workspace();
  f.orchestration().assign({ repoId, workerId: orphan }, false, { workerId: retired, revision: '0' });
  f.store().set('workers', retired, { workerId: retired, repoId, state: 'archived' });
  for (const [name, target] of [['an Orchestrator', f.first], ['a direct conversation', direct],
    ['a manual conversation', manual], ['a worker whose parent is gone', orphan]] as const) {
    const before = mode(target);
    f.refuse(f.job(f.second, target), /Nothing was queued/);
    assert.deepEqual(mode(target), before, name);
  }
});
