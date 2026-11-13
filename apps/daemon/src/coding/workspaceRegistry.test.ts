import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CodeRequestSchema, type WorkerWorkspace } from '@lucidity/shared';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { RuntimeStore } from '../runtimeStore.js';
import { WorkspaceRegistry, nextPortBlock, nextWorkerTitle } from './workspaceRegistry.js';
import { ensureWorkspace, sessionWorktreePath } from './worktree.js';
import { WorkspaceOverviews } from './workspaceOverview.js';
import { overviewEntry } from './overviewSources.js';
import type { TitleGenerator } from './workspaceTitle.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'lucid-workspaces-'));
  const remote = join(root, 'remote'), repo = join(root, 'repo'), base = join(root, 'workers');
  mkdirSync(remote);
  git(remote, 'init', '-q', '-b', 'main');
  git(remote, 'config', 'user.name', 'test'); git(remote, 'config', 'user.email', 'test@example.com');
  writeFileSync(join(remote, 'README'), 'base');
  git(remote, 'add', '.'); git(remote, 'commit', '-qm', 'initial');
  git(root, 'clone', remote, repo);
  git(repo, 'config', 'user.name', 'test'); git(repo, 'config', 'user.email', 'test@example.com');
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  const repos = () => [{ id: 'repo', path: repo }];
  const registry = new WorkspaceRegistry(store, repos, base);
  return { root, remote, repo, base, store, registry, repos,
    close: () => { store.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('descriptive worktrees retain distinct compact names across restart and legacy migration', async () => {
  const f = fixture();
  try {
    const doctor = await f.registry.create('repo', uuidv7(), 'Lucidity Doctor');
    const normal = await f.registry.create('repo', uuidv7());
    assert.equal(doctor.title, 'Lucidity Doctor');
    assert.equal(doctor.shortName, 'Worktree 1');
    assert.equal(normal.title, 'Worktree 2');
    assert.equal(normal.shortName, 'Worktree 2');
    // Simulate records saved before compact names existed, preserving their paths.
    for (const worker of f.store.list<WorkerWorkspace>('workers')) {
      delete worker.shortName;
      f.store.set('workers', worker.workerId, worker);
    }
    const migrated = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(migrated.list().find(w => w.workerId === normal.workerId)?.shortName, 'Worktree 2');
    const custom = migrated.list().find(w => w.workerId === doctor.workerId)!;
    assert.equal(custom.title, 'Lucidity Doctor');
    assert.equal(custom.shortName, 'Worktree 3');
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(restarted.list().find(w => w.workerId === doctor.workerId)?.shortName, custom.shortName);
    const next = await restarted.create('repo', uuidv7(), 'Another task');
    assert.equal(next.shortName, 'Worktree 4');
    assert.equal((await restarted.create('repo', next.workerId)).shortName, 'Worktree 4');
  } finally { f.close(); }
});

test('default titles wait for three exchanges, survive restart and preserve custom names', async () => {
  const f = fixture();
  const exchanges: Parameters<TitleGenerator>[0][] = [];
  let fail = true;
  const generate: TitleGenerator = async exchange => {
    exchanges.push(exchange);
    if (fail) throw new Error('Offline');
    return 'Repair message delivery';
  };
  let registry = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, generate);
  const complete = (workerId: string, prompt: string, type: 'done' | 'error' = 'done') => {
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, workerId, repoId: 'repo', prompt, stream: true };
    f.store.accept(request);
    f.store.append(request.id, type === 'done' ? { type, text: 'Delivery repaired.' } : { type, message: 'Failed' });
    registry.refreshOverview(request);
    return request;
  };
  try {
    const worker = await registry.create('repo', uuidv7());
    complete(worker.workerId, 'Failed attempt', 'error');
    await registry.drainTitles();
    assert.equal(exchanges.length, 0);
    complete(worker.workerId, 'hi');
    complete(worker.workerId, '/clear');
    complete(worker.workerId, 'Fix message delivery');
    await registry.drainTitles();
    assert.equal(exchanges.length, 0);
    const third = complete(worker.workerId, 'Verify the delivery fix');
    registry.refreshOverview(third); // Duplicate terminal delivery shares generation.
    await registry.drainTitles();
    assert.equal(exchanges.length, 1);
    assert.equal(registry.list()[0]!.title, worker.shortName);
    fail = false;
    registry = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, generate);
    await registry.drainTitles();
    assert.equal(registry.list()[0]!.title, 'Repair message delivery');
    assert.equal(registry.list()[0]!.shortName, worker.shortName);
    complete(worker.workerId, 'Completely different task');
    await registry.drainTitles();
    assert.equal(exchanges.length, 2);
    assert.ok(exchanges.every(e => e.prompt === 'Verify the delivery fix' && e.reply === 'Delivery repaired.'));
    assert.deepEqual(exchanges[0]?.conversation?.filter(entry => entry.role === 'user').map(entry => entry.text), ['hi', 'Fix message delivery', 'Verify the delivery fix']);
    for (const title of ['Lucidity Doctor', 'Worktree 2']) {
      const custom = await registry.create('repo', uuidv7(), title);
      complete(custom.workerId, 'Rename this');
      complete(custom.workerId, 'Rename this again');
      complete(custom.workerId, 'Still rename this');
      await registry.drainTitles();
      assert.equal(registry.list().find(w => w.workerId === custom.workerId)!.title, title);
    }
    assert.equal(exchanges.length, 2);
  } finally { await registry.drainTitles(); f.close(); }
});

test('inconclusive naming waits for more context without regenerating on reads or restart', async () => {
  const f = fixture();
  const contexts: Parameters<TitleGenerator>[0][] = [];
  const generate: TitleGenerator = async context => { contexts.push(context); return contexts.length === 1 ? null : 'Fix billing errors'; };
  let registry = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, generate);
  try {
    const worker = await registry.create('repo', uuidv7());
    const complete = async (prompt: string) => {
      const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, workerId: worker.workerId, repoId: 'repo', prompt, stream: true };
      f.store.accept(request); f.store.append(request.id, { type: 'done', text: 'Reply' });
      registry.refreshOverview(request); await registry.drainTitles();
      return request;
    };
    await complete('hi'); await complete('hello');
    const greeting = await complete('how are you');
    assert.equal(contexts.length, 1);
    assert.equal(registry.list()[0]?.title, worker.shortName);
    registry.refreshOverview(greeting); await registry.drainTitles();
    registry = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, generate);
    await registry.drainTitles();
    assert.equal(contexts.length, 1);
    await complete('Investigate billing errors'); await complete('The balance API fails');
    assert.equal(contexts.length, 1);
    await complete('Fix stale errors after a successful request');
    assert.equal(registry.list()[0]?.title, 'Fix billing errors');
    assert.equal(contexts.length, 2);
    assert.equal(contexts[1]?.conversation?.[0]?.text, 'Investigate billing errors');
    await complete('Another task');
    assert.equal(contexts.length, 2);
  } finally { await registry.drainTitles(); f.close(); }
});

test('old automatic greeting names recover but manual and explicitly refreshed names stay fixed', async () => {
  const f = fixture();
  let calls = 0;
  try {
    const workers = [];
    for (const source of ['generated', 'custom', 'refreshed'] as const) {
      const worker = await f.registry.create('repo', uuidv7(), 'Initial Greeting');
      workers.push(worker);
      f.store.set('workers', worker.workerId, { ...f.store.get<object>('workers', worker.workerId),
        titleSource: source === 'custom' ? 'custom' : 'generated', ...(source === 'refreshed' ? { titleRevision: 'explicit' } : {}) });
      for (const prompt of ['hi', 'Investigate billing errors', 'Fix the stale failure']) {
        const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, workerId: worker.workerId, repoId: 'repo', prompt, stream: true };
        f.store.accept(request); f.store.append(request.id, { type: 'done', text: 'Reply' });
      }
    }
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, async () => { calls++; return 'Fix billing errors'; });
    await restarted.drainTitles();
    assert.equal(calls, 1);
    assert.deepEqual(workers.map(worker => restarted.list().find(item => item.workerId === worker.workerId)?.title),
      ['Fix billing errors', 'Initial Greeting', 'Initial Greeting']);
    const again = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, async () => { calls++; return 'Unexpected rename'; });
    await again.drainTitles();
    assert.equal(calls, 1);
  } finally { f.close(); }
});

test('late title generation does not overwrite renamed or archived worktrees', async () => {
  const f = fixture();
  let finish!: (title: string) => void;
  const registry = new WorkspaceRegistry(f.store, f.repos, f.base, undefined,
    () => new Promise<string>(resolve => { finish = resolve; }));
  try {
    for (const change of [{ title: 'User chosen' }, { state: 'archived' }]) {
      const worker = await registry.create('repo', uuidv7());
      for (let i = 0; i < 2; i++) {
        const early = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, workerId: worker.workerId, repoId: 'repo', prompt: 'Discuss the fix', stream: true };
        f.store.accept(early); f.store.append(early.id, { type: 'done', text: 'Discussed.' });
      }
      const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, workerId: worker.workerId, repoId: 'repo', prompt: 'Fix it', stream: true };
      f.store.accept(request); f.store.append(request.id, { type: 'done', text: 'Fixed.' });
      registry.refreshOverview(request);
      await Promise.resolve();
      if (change.title) await registry.command({ action: 'rename', repoId: 'repo', workerId: worker.workerId, title: change.title });
      else f.store.set('workers', worker.workerId, { ...f.store.get<object>('workers', worker.workerId), ...change });
      finish('Generated title'); await registry.drainTitles();
      assert.notEqual(registry.list().find(w => w.workerId === worker.workerId)!.title, 'Generated title');
    }
  } finally { f.close(); }
});

test('manual rename preserves the worktree identity and rejects invalid or unavailable targets', async () => {
  const f = fixture();
  try {
    const worker = await f.registry.create('repo', uuidv7());
    const rename = (title: string) => f.registry.command({ action: 'rename', repoId: 'repo', workerId: worker.workerId, title });
    const snapshot = await rename('  Custom task  ');
    const named = snapshot.workers.find(w => w.workerId === worker.workerId)!;
    assert.equal(named.title, 'Custom task');
    assert.equal(named.shortName, worker.shortName);
    assert.equal(named.branch, worker.branch);
    assert.equal(named.conversationId, worker.conversationId);
    for (const title of ['', 'a'.repeat(201), 'Two\nlines']) await assert.rejects(rename(title));
    await assert.rejects(f.registry.command({ action: 'rename', repoId: 'repo', workerId: uuidv7(), title: 'Missing' }));
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId: worker.workerId });
    await assert.rejects(rename('Archived'));
  } finally { f.close(); }
});

test('explicit name refresh uses saved Activity and recent conversation, then stays fixed', async () => {
  const f = fixture();
  const contexts: Parameters<TitleGenerator>[0][] = [];
  let summaryCalls = 0;
  const overviews = new WorkspaceOverviews(f.store, async () => { summaryCalls++; throw new Error('Not needed'); });
  const registry = new WorkspaceRegistry(f.store, f.repos, f.base, overviews, async context => {
    contexts.push(context); return 'Improve Activity';
  });
  try {
    const worker = await registry.create('repo', uuidv7(), 'Custom name');
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, workerId: worker.workerId, repoId: 'repo', prompt: 'Improve Activity', stream: true };
    f.store.accept(request); f.store.append(request.id, { type: 'done', text: 'Activity improved.' });
    f.store.set('conversation-overviews', worker.conversationId, { overview: { title: 'Previous task', summary: 'Earlier work', topics: [] } });
    const snapshot = await registry.command({ action: 'refresh-title', repoId: 'repo', workerId: worker.workerId });
    assert.equal(snapshot.workers[0]?.title, 'Improve Activity');
    assert.equal(snapshot.workers[0]?.shortName, worker.shortName);
    assert.equal(snapshot.workers[0]?.branch, worker.branch);
    assert.equal(snapshot.workers[0]?.conversationId, worker.conversationId);
    assert.equal(summaryCalls, 0);
    assert.deepEqual(contexts[0]?.refresh, { activity: { title: 'Previous task', summary: 'Earlier work' },
      conversation: [{ role: 'user', text: 'Improve Activity' }, { role: 'assistant', text: 'Activity improved.' }] });
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, async () => { throw new Error('Must stay fixed'); });
    restarted.refreshOverview(request); await restarted.drainTitles();
    assert.equal(restarted.list()[0]?.title, 'Improve Activity');
  } finally { f.close(); }
});

test('name refresh rejects empty context and duplicate requests, preserves edits, archive and failures', async () => {
  const f = fixture();
  let finish!: (title: string) => void;
  let fail!: (error: Error) => void;
  const registry = new WorkspaceRegistry(f.store, f.repos, f.base, undefined,
    () => new Promise<string>((resolve, reject) => { finish = resolve; fail = reject; }));
  try {
    for (const change of ['rename', 'archive', 'failure', 'hidden']) {
      const worker = await registry.create('repo', uuidv7(), 'Original name');
      const refresh = () => registry.command({ action: 'refresh-title', repoId: 'repo', workerId: worker.workerId });
      await assert.rejects(refresh(), /Start a conversation/);
      const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, workerId: worker.workerId, repoId: 'repo', prompt: 'New work', stream: true };
      f.store.accept(request); f.store.append(request.id, { type: 'done', text: 'Completed reply.' });
      const pending = assert.rejects(refresh(), /changed|Offline/);
      await Promise.resolve();
      await assert.rejects(refresh(), /already being generated/);
      if (change === 'rename') await registry.command({ action: 'rename', repoId: 'repo', workerId: worker.workerId, title: worker.title });
      if (change === 'archive') await registry.command({ action: 'archive', repoId: 'repo', workerId: worker.workerId });
      if (change === 'hidden') f.store.set('memory-hidden-conversations', worker.conversationId, true);
      if (change === 'failure') fail(new Error('Offline')); else finish('Generated name');
      await pending;
      assert.equal(registry.list().find(w => w.workerId === worker.workerId)?.title, 'Original name');
      if (change === 'archive' || change === 'hidden') await assert.rejects(refresh(), /unavailable/);
    }
  } finally { f.close(); }
});

test('overviews use completed history, accepted corrections and the current Main revision', async () => {
  const f = fixture();
  const prompts: string[] = [];
  const overviews = new WorkspaceOverviews(f.store, async input => {
    prompts.push(input.userPrompt);
    return { text: JSON.stringify({ title: 'Main work', summary: 'Discussing the toast.', topics: [
      { id: null, mergedFrom: [], title: 'Toast', summary: 'Keep its height.', sources: ['s0', 's1', 's2'],
        decisions: [{ text: 'Keep the height.', sources: ['s1'] }] }] }) };
  });
  const registry = new WorkspaceRegistry(f.store, f.repos, f.base, overviews);
  try {
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const,
      repoId: 'repo', prompt: 'Improve the toast', stream: true };
    f.store.accept(request);
    registry.recordOverviewSteering(request.id, 'correction', 'Keep the height');
    registry.recordOverviewSteering(request.id, 'correction', 'Keep the height');
    const history = await registry.command({ action: 'history', repoId: 'repo', checkout: true });
    assert.deepEqual(history.runs?.find(run => run.requestId === request.id)?.steering,
      [{ id: 'correction', prompt: 'Keep the height', afterSeq: f.store.status(request.id).maxSeq }]);
    assert.equal((await registry.command({ action: 'overview', repoId: 'repo' })).overviewState?.status, 'empty');
    f.store.append(request.id, { type: 'done', text: 'Spacing changed.' });
    f.store.accept({ ...request, id: uuidv7(), workerId: uuidv7(), prompt: 'Other worktree' });
    registry.refreshOverview(request);
    await overviews.drain();
    assert.equal(prompts.length, 1);
    assert.deepEqual(JSON.parse(prompts[0]!).conversation.map((e: { text: string }) => e.text),
      ['Improve the toast', 'Keep the height', 'Spacing changed.']);
    assert.equal((await registry.command({ action: 'overview', repoId: 'repo' })).overviewState?.status, 'ready');
    const summary = registry.overview({ repoId: 'repo' }).overviewState!.overview!;
    const source = summary.topics[0]!.decisionSources![0]![0]!;
    const corpus = registry.recallDocuments();
    const topic = corpus.find(doc => doc.kind === 'topic')!;
    assert.ok(topic.sourceIds?.length);
    assert.ok(topic.sourceIds!.every(ref => corpus.some(doc => doc.id === ref.id && doc.revision === ref.revision && doc.kind === 'message')));
    assert.equal(source.messageId, 'correction');
    assert.equal(source.requestId, request.id);
    const opened = await registry.command({ action: 'overview-source', repoId: 'repo', source });
    assert.equal(opened.sourceResult?.status, 'available');
    if (opened.sourceResult?.status === 'available') assert.equal(opened.sourceResult.text, 'Keep the height');
    const wrongConversation = await registry.command({ action: 'overview-source', repoId: 'repo',
      source: { ...source, conversationId: 'other' } });
    assert.equal(wrongConversation.sourceResult?.status, 'unavailable');
    registry.recordOverviewSteering(request.id, 'correction', 'Change the height');
    assert.equal(registry.recallDocuments().some(doc => doc.kind === 'topic'), false);
    assert.equal((await registry.command({ action: 'overview-source', repoId: 'repo', source })).sourceResult?.status, 'changed');
    await assert.rejects(registry.command({ action: 'overview', repoId: 'repo', workerId: uuidv7() }), /not registered/);
    await registry.command({ action: 'clear-history', checkout: true, repoId: 'repo' }, 'clear');
    assert.equal((await registry.command({ action: 'overview-source', repoId: 'repo', source })).sourceResult?.status, 'unavailable');
    assert.equal((await registry.command({ action: 'overview', repoId: 'repo' })).overviewState?.status, 'empty');
  } finally { await overviews.drain(); f.close(); }
});

test('legacy source references resolve only while the exact imported message remains', async () => {
  const f = fixture();
  try {
    const result = await f.registry.command({ action: 'import', checkout: true, repoId: 'repo',
      legacy: { messages: [{ id: 'old-message', role: 'user', text: 'Keep this decision.' }] } });
    const conversationId = `${result.checkout!.conversationId}:${result.checkout!.revision}`;
    const source = overviewEntry({ conversationId, messageId: 'old-message', kind: 'legacy' }, 'user', 'Keep this decision.').source;
    assert.equal((await f.registry.command({ action: 'overview-source', repoId: 'repo', source })).sourceResult?.status, 'available');
    const missing = { ...source, messageId: 'missing-message' };
    assert.equal((await f.registry.command({ action: 'overview-source', repoId: 'repo', source: missing })).sourceResult?.status, 'unavailable');
    await f.registry.command({ action: 'clear-history', checkout: true, repoId: 'repo' }, 'clear-legacy');
    assert.equal((await f.registry.command({ action: 'overview-source', repoId: 'repo', source })).sourceResult?.status, 'unavailable');
  } finally { f.close(); }
});

test('Main history imports once, rebuilds after restart and stays separate from workers', async () => {
  const f = fixture();
  try {
    const legacy = { messages: [{ id: 'old', role: 'lucid' as const, text: 'Local history' }], resume: 'old-session' };
    const command = { action: 'import' as const, checkout: true, repoId: 'repo', legacy };
    await f.registry.command(command, 'import-once');
    await f.registry.command(command, 'import-once');
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const, repoId: 'repo', prompt: 'continue', stream: true };
    f.store.accept(request);
    f.store.append(request.id, { type: 'done', text: 'Completed', sessionId: 'current-session' });
    f.store.accept({ ...request, id: uuidv7(), workerId: uuidv7(), mode: 'worktree', prompt: 'other workspace' });
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    const history = await restarted.command({ action: 'history', checkout: true, repoId: 'repo' });
    assert.deepEqual(history.legacyMessages, legacy.messages);
    assert.deepEqual(history.runs?.map((run) => run.prompt), ['continue']);
    assert.equal(history.checkout?.resume, 'current-session');
    assert.equal(restarted.resume({ ...request, resume: 'old-session' }), 'current-session');
    assert.equal(git(f.repo, 'worktree', 'list', '--porcelain').split('worktree ').length, 2);
  } finally { f.close(); }
});

test('opened Main conversations survive devices and restart without creating a turn', async () => {
  const f = fixture();
  try {
    assert.deepEqual(f.registry.snapshot().openedCheckouts, []);
    await f.registry.command({ action: 'history', checkout: true, repoId: 'repo' });
    assert.deepEqual(f.registry.snapshot().openedCheckouts, [], 'background history is not navigation');
    let updates = 0;
    f.registry.subscribe(() => updates++);
    const history = await f.registry.command({ action: 'history', checkout: true, repoId: 'repo', open: true });
    await f.registry.command({ action: 'history', checkout: true, repoId: 'repo', open: true });
    assert.equal(updates, 1);
    assert.deepEqual(history.runs, []);
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.deepEqual(restarted.snapshot().openedCheckouts, ['repo']);
    assert.deepEqual(restarted.snapshot('other-repository').openedCheckouts, []);
    assert.equal(f.store.lastCommand(history.checkout!.conversationId), undefined);
  } finally { f.close(); }
});

test('existing Main work is discoverable without opening every configured repository', async () => {
  const f = fixture();
  try {
    f.store.accept({ id: uuidv7(), kind: 'code', senderKind: 'human', mode: 'in-place', repoId: 'repo', prompt: 'Saved mobile work', stream: true });
    assert.deepEqual(f.registry.snapshot().openedCheckouts, ['repo']);
  } finally { f.close(); }
});

test('review continuation cannot move to a repointed repository after admission or restart', async () => {
  const f = fixture();
  try {
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const, repoId: 'repo', prompt: 'Edit the file', stream: true };
    f.store.accept(request);
    f.store.reconcile(() => false);
    const command = { action: 'inspect-run' as const, checkout: true, repoId: 'repo', requestId: request.id };
    const snapshot = await f.registry.command(command);
    const continueCommand = { ...command, action: 'continue-run' as const, reviewId: snapshot.review!.reviewId, instruction: 'Check the saved changes first' };
    const continuation = f.registry.continuation(continueCommand);
    const changed = new WorkspaceRegistry(f.store, () => [{ id: 'repo', path: f.remote }], f.base);
    assert.throws(() => changed.continuation(continueCommand), /workspace changed/);
    await assert.rejects(changed.prepare(continuation), /workspace changed/);
    assert.equal((await f.registry.prepare(continuation)).path, f.repo);
    f.store.accept(continuation);
    const history = await f.registry.command({ action: 'history', repoId: 'repo', checkout: true });
    assert.equal(history.runs?.find((run) => run.requestId === request.id)?.reviewedContinuationId, continuation.id);
  } finally { f.close(); }
});

test('clearing Main creates a durable boundary without deleting receipts or checkout files', async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.repo, 'draft'), 'keep my changes');
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const, repoId: 'repo', prompt: 'work', stream: true };
    f.store.accept(request);
    await assert.rejects(f.registry.command({ action: 'clear-history', checkout: true, repoId: 'repo' }), /active and queued/);
    f.store.append(request.id, { type: 'done', text: 'Done', sessionId: 'old-session' });
    const clear = { action: 'clear-history' as const, checkout: true, repoId: 'repo', revision: '0' };
    const cleared = await f.registry.command(clear, 'clear-once');
    assert.equal(cleared.checkout?.revision, 'clear-once');
    assert.deepEqual(cleared.runs, []);
    assert.equal(cleared.checkout?.resume, undefined);
    assert.equal(f.registry.resume({ ...request, resume: 'old-session' }), undefined);
    assert.equal(f.store.read(request.id).terminated, true);
    assert.equal(readFileSync(join(f.repo, 'draft'), 'utf8'), 'keep my changes');
    await assert.rejects(f.registry.command({ action: 'import', checkout: true, repoId: 'repo',
      legacy: { messages: [{ id: 'stale', role: 'user', text: 'Old cached message' }] } }), /conversation changed/);
    const next = { ...request, id: uuidv7(), prompt: 'new context' };
    f.store.accept(next);
    f.store.append(next.id, { type: 'done', text: 'New answer', sessionId: 'new-session' });
    const repeated = await f.registry.command(clear, 'clear-once');
    assert.deepEqual(repeated.runs?.map((run) => run.requestId), [next.id]);
    assert.equal(repeated.checkout?.resume, 'new-session');
    assert.equal((await f.registry.command({ action: 'history', checkout: true, repoId: 'repo', before: next.id })).runs?.length, 0);
  } finally { f.close(); }
});

test('new workers fetch the remote base without changing a dirty feature checkout', async () => {
  const f = fixture();
  try {
    git(f.repo, 'checkout', '-qb', 'local-feature');
    writeFileSync(join(f.repo, 'dirty.txt'), 'local changes');
    writeFileSync(join(f.remote, 'new.txt'), 'remote update');
    git(f.remote, 'add', '.'); git(f.remote, 'commit', '-qm', 'remote update');
    const id = uuidv7();
    const worker = await f.registry.create('repo', id, 'Existing feature');
    assert.equal(worker.baseRef, 'origin/main');
    assert.equal(worker.baseSha, git(f.remote, 'rev-parse', 'HEAD'));
    assert.equal(git(f.repo, 'branch', '--show-current'), 'local-feature');
    assert.equal(readFileSync(join(f.repo, 'dirty.txt'), 'utf8'), 'local changes');
    const path = sessionWorktreePath('repo', f.base, id);
    assert.equal(readFileSync(join(path, 'new.txt'), 'utf8'), 'remote update');
    writeFileSync(join(path, 'unfinished'), 'keep');
    assert.equal((await f.registry.create('repo', id)).workerId, id);
    assert.equal(readFileSync(join(path, 'unfinished'), 'utf8'), 'keep');
  } finally { f.close(); }
});

test('archive frees the folder and restore brings back committed and uncommitted work', async () => {
  const f = fixture();
  try {
    const id = uuidv7();
    await f.registry.create('repo', id);
    const path = sessionWorktreePath('repo', f.base, id);
    writeFileSync(join(path, 'committed'), 'done');
    git(path, 'add', 'committed'); git(path, '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'work');
    writeFileSync(join(path, 'draft'), 'unfinished');
    writeFileSync(join(path, 'README'), 'edited');
    rmSync(join(path, 'committed'));
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId: id });
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(restarted.list()[0]?.state, 'archived');
    assert.equal(existsSync(path), false);
    assert.match(git(f.repo, 'for-each-ref', 'refs/lucid/archived'), new RegExp(id));
    await assert.rejects(restarted.prepare({ id: uuidv7(), repoId: 'repo', workerId: id, prompt: 'work' }), /Restore/);
    await restarted.command({ action: 'restore', repoId: 'repo', workerId: id });
    assert.equal(restarted.list()[0]?.state, 'ready');
    assert.equal(readFileSync(join(path, 'draft'), 'utf8'), 'unfinished');
    assert.equal(readFileSync(join(path, 'README'), 'utf8'), 'edited');
    assert.equal(existsSync(join(path, 'committed')), false);
    assert.equal(git(path, 'log', '-1', '--format=%s'), 'work');
    assert.equal(git(f.repo, 'for-each-ref', 'refs/lucid/archived'), '');
  } finally { f.close(); }
});

const commitIn = (path: string, file: string) => {
  writeFileSync(join(path, file), 'done');
  git(path, 'add', file); git(path, '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', `add ${file}`);
};

test('deleting an archived worktree removes its record, branch and snapshot', async () => {
  const f = fixture();
  try {
    const id = uuidv7(), other = uuidv7();
    await f.registry.create('repo', id);
    await f.registry.create('repo', other);
    await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: id, prompt: 'work' });
    const conversation = f.registry.list().find((worker) => worker.workerId === id)!.conversationId;
    assert.ok(f.store.get('workspaces', conversation));
    await assert.rejects(f.registry.command({ action: 'delete', repoId: 'repo', workerId: id }), /Archive this worktree/);
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId: id });
    const snapshot = await f.registry.command({ action: 'delete', repoId: 'repo', workerId: id });
    assert.equal(snapshot.unmerged, undefined);
    assert.deepEqual(snapshot.workers.map((worker) => worker.workerId), [other]);
    assert.equal(f.store.get('workers', id), undefined);
    assert.equal(f.store.get('workspaces', conversation), undefined);
    assert.equal(git(f.repo, 'for-each-ref', 'refs/lucid/archived'), '');
    assert.equal(git(f.repo, 'branch', '--list', `wt/repo/${id}`), '');
    assert.notEqual(git(f.repo, 'branch', '--list', `wt/repo/${other}`), '');
    // A second device may ask again for a worktree that is already gone.
    assert.deepEqual((await f.registry.command({ action: 'delete', repoId: 'repo', workerId: id })).workers.map((worker) => worker.workerId), [other]);
  } finally { f.close(); }
});

test('deleting a worktree with unmerged work answers with what would be lost until forced', async () => {
  const f = fixture();
  try {
    const id = uuidv7();
    await f.registry.create('repo', id);
    const path = sessionWorktreePath('repo', f.base, id);
    commitIn(path, 'one'); commitIn(path, 'two');
    writeFileSync(join(path, 'draft'), 'unfinished');
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId: id });
    const refused = await f.registry.command({ action: 'delete', repoId: 'repo', workerId: id });
    assert.deepEqual(refused.unmerged, { commits: 2, uncommitted: true });
    assert.equal(refused.workers[0]?.state, 'archived');
    assert.match(git(f.repo, 'for-each-ref', 'refs/lucid/archived'), new RegExp(id));
    assert.notEqual(git(f.repo, 'branch', '--list', `wt/repo/${id}`), '');
    const forced = await f.registry.command({ action: 'delete', repoId: 'repo', workerId: id, force: true });
    assert.deepEqual(forced, { workers: [] });
    assert.equal(git(f.repo, 'for-each-ref', 'refs/lucid/archived'), '');
    assert.equal(git(f.repo, 'branch', '--list', `wt/repo/${id}`), '');
  } finally { f.close(); }
});

test('a branch deleted on archive still has its commits counted from the snapshot', async () => {
  const f = fixture();
  try {
    const id = uuidv7();
    await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: [], deleteBranchOnArchive: true } });
    await f.registry.create('repo', id);
    commitIn(sessionWorktreePath('repo', f.base, id), 'one');
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId: id });
    assert.equal(git(f.repo, 'branch', '--list', `wt/repo/${id}`), '');
    const refused = await f.registry.command({ action: 'delete', repoId: 'repo', workerId: id });
    assert.deepEqual(refused.unmerged, { commits: 1, uncommitted: false });
    assert.deepEqual(await f.registry.command({ action: 'delete', repoId: 'repo', workerId: id, force: true }), { workers: [] });
    assert.equal(git(f.repo, 'for-each-ref', 'refs/lucid/archived'), '');
  } finally { f.close(); }
});

test('work that was pushed or rebase-merged into the base is not unmerged', async () => {
  const f = fixture();
  try {
    const merged = uuidv7(), pushed = uuidv7();
    await f.registry.create('repo', merged);
    await f.registry.create('repo', pushed);
    commitIn(sessionWorktreePath('repo', f.base, merged), 'merged');
    commitIn(sessionWorktreePath('repo', f.base, pushed), 'pushed');
    git(f.repo, 'push', '-q', 'origin', `wt/repo/${pushed}`);
    // The base moves on and takes the change under a new sha, as a rebase merge does.
    commitIn(f.remote, 'unrelated');
    git(f.remote, 'fetch', '-q', f.repo, `wt/repo/${merged}`);
    git(f.remote, 'cherry-pick', 'FETCH_HEAD');
    for (const id of [merged, pushed]) {
      await f.registry.command({ action: 'archive', repoId: 'repo', workerId: id });
      assert.equal((await f.registry.command({ action: 'delete', repoId: 'repo', workerId: id })).unmerged, undefined);
    }
    assert.deepEqual(f.registry.list(), []);
    assert.notEqual(git(f.repo, 'branch', '-r', '--list', `origin/wt/repo/${pushed}`), '');
  } finally { f.close(); }
});

test('legacy import is idempotent and keeps the phone transcript and provider binding', async () => {
  const f = fixture();
  try {
    const id = uuidv7();
    const command = { action: 'import' as const, repoId: 'repo', workerId: id, title: 'Existing feature',
      legacy: { resume: 'native-session', messages: [{ id: 'old-message', role: 'lucid' as const, text: 'Earlier result' }] } };
    await f.registry.command(command);
    await f.registry.command(command);
    const snapshot = await f.registry.command({ action: 'history', repoId: 'repo', workerId: id });
    assert.equal(snapshot.workers.length, 1);
    assert.equal(snapshot.workers[0]?.resume, 'native-session');
    assert.equal(snapshot.legacyMessages?.[0]?.text, 'Earlier result');
  } finally { f.close(); }
});

test('an unavailable remote fails creation without silently using local HEAD', async () => {
  const f = fixture();
  try {
    git(f.repo, 'remote', 'set-url', 'origin', join(f.root, 'missing'));
    const id = uuidv7();
    await assert.rejects(f.registry.create('repo', id));
    assert.equal(f.registry.list()[0]?.state, 'setup_failed');
    git(f.repo, 'remote', 'set-url', 'origin', f.remote);
    await f.registry.create('repo', id);
    assert.equal(f.registry.list().length, 1);
    assert.equal(f.registry.list()[0]?.state, 'ready');
  } finally { f.close(); }
});

test('the old single-worktree conversation becomes a worker at its original provider cwd', async () => {
  const f = fixture();
  try {
    const original = await ensureWorkspace(f.repo, 'repo', { baseDir: f.base });
    writeFileSync(join(original.path, 'unfinished'), 'keep');
    const command = { action: 'import' as const, repoId: 'repo', title: 'Previous workspace',
      legacy: { messages: [], resume: 'old-native-thread', sessionCheckout: true } };
    const first = await f.registry.command(command);
    const again = await f.registry.command(command);
    assert.equal(again.workers.length, 1);
    const workerId = first.workers[0]!.workerId;
    const request = { id: uuidv7(), repoId: 'repo', workerId, prompt: 'continue' };
    assert.equal(f.registry.resume(request), 'old-native-thread');
    assert.equal(f.registry.resume({ ...request, provider: 'codex' }), undefined);
    const workspace = await f.registry.prepare(request);
    assert.equal(workspace.path, original.path);
    assert.equal(readFileSync(join(workspace.path, 'unfinished'), 'utf8'), 'keep');
  } finally { f.close(); }
});


test('retrying failed setup retains its fetched base even when the remote advances', async () => {
  const f = fixture();
  try {
    mkdirSync(f.base); chmodSync(f.base, 0o500);
    const id = uuidv7();
    await assert.rejects(f.registry.create('repo', id));
    const pinned = f.registry.list()[0]!.baseSha;
    assert.equal(pinned, git(f.remote, 'rev-parse', 'HEAD'));
    writeFileSync(join(f.remote, 'later'), 'next change');
    git(f.remote, 'add', '.'); git(f.remote, 'commit', '-qm', 'advance');
    chmodSync(f.base, 0o700);
    const worker = await f.registry.create('repo', id);
    assert.equal(worker.baseSha, pinned);
    assert.equal(existsSync(join(sessionWorktreePath('repo', f.base, id), 'later')), false);
  } finally { chmodSync(f.base, 0o700); f.close(); }
});

test('unnamed workers are numbered within their repository', async () => {
  const f = fixture();
  try {
    assert.equal((await f.registry.create('repo', uuidv7())).title, 'Worktree 1');
    const second = await f.registry.create('repo', uuidv7());
    assert.equal(second.title, 'Worktree 2');
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId: second.workerId });
    assert.equal((await f.registry.create('repo', uuidv7())).title, 'Worktree 3');
    assert.equal(nextWorkerTitle(['Delhi', 'Worktree 4', 'Worktree draft']), 'Worktree 5');
  } finally { f.close(); }
});

test('each worktree keeps its own block of ports, and its turns and setup command are told', async () => {
  const f = fixture();
  try {
    await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: [], setup: 'printf %s $LUCIDITY_PORT > port' } });
    const first = await f.registry.create('repo', uuidv7());
    const second = await f.registry.create('repo', uuidv7());
    assert.equal(first.port, 4100);
    assert.equal(second.port, 4110);
    const turn = await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: second.workerId, prompt: 'work' });
    assert.deepEqual(turn.env, { LUCIDITY_PORT: '4110', LUCIDITY_WORKTREE_NAME: 'Worktree 2' });
    assert.equal(readFileSync(join(turn.path, 'port'), 'utf8'), '4110');
    // An archived worktree keeps its block, so a restore cannot collide with a newer one.
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId: first.workerId });
    assert.equal((await f.registry.create('repo', uuidv7())).port, 4120);
    // A worktree from before ports existed gets one on its next turn.
    const old = f.store.get<Record<string, unknown>>('workers', second.workerId)!;
    f.store.set('workers', second.workerId, { ...old, port: undefined });
    assert.equal((await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: second.workerId, prompt: 'work' })).env?.LUCIDITY_PORT, '4110');
    // The main session is not a worktree and keeps the default ports.
    assert.equal((await f.registry.prepare({ id: uuidv7(), repoId: 'repo', prompt: 'work' })).env, undefined);
    assert.equal(nextPortBlock([4100, undefined, 4120]), 4110);
  } finally { f.close(); }
});


test('setup pushes running and settled snapshots on success and failure', async () => {
  const f = fixture();
  try {
    for (const failed of [false, true]) {
      f.store.set('repo-settings', 'repo', { copy: [], setup: failed ? 'echo fixture-setup-failed >&2; exit 1' : 'echo ready > setup-result' });
      const workerId = uuidv7();
      const updates: Array<{ revision: number; setup?: string; error?: string }> = [];
      const unsubscribe = f.registry.subscribe(() => {
        const snapshot = f.registry.snapshot();
        const worker = snapshot.workers.find(w => w.workerId === workerId);
        if (worker) updates.push({ revision: snapshot.scope!.revision, setup: worker.setup, error: worker.error });
      });
      try {
        await f.registry.create('repo', workerId);
        await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId, prompt: 'work' });
        const running = updates.find(update => update.setup === 'running');
        assert.ok(running, 'subscribers see setup start without another request');
        const settled = updates.at(-1)!;
        assert.equal(settled.setup, failed ? 'failed' : undefined);
        assert.ok(settled.revision > running.revision, 'the final push supersedes the running state');
        if (failed) assert.match(settled.error!, /fixture-setup-failed/);
      } finally { unsubscribe(); }
    }
  } finally { f.close(); }
});

test('repository verification defers copying and setup across restarts until execution', async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.repo, 'local.env'), 'private setup input');
    f.store.set('repo-settings', 'repo', { copy: ['local.env'], setup: 'echo ready > setup-result' });
    const request = { id: uuidv7(), workerId: uuidv7(), repoId: 'repo', prompt: 'fix repo' };
    const ws = await f.registry.prepare(request, { deferSetup: true });
    assert.equal(existsSync(join(ws.path, 'local.env')), false);
    assert.equal(existsSync(join(ws.path, 'setup-result')), false);
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    await restarted.prepare(request, { deferSetup: true });
    assert.equal(existsSync(join(ws.path, 'setup-result')), false);
    await restarted.prepare(request);
    assert.equal(readFileSync(join(ws.path, 'local.env'), 'utf8'), 'private setup input');
    assert.equal(readFileSync(join(ws.path, 'setup-result'), 'utf8').trim(), 'ready');
    writeFileSync(join(ws.path, 'setup-result'), 'keep');
    await restarted.prepare(request);
    assert.equal(readFileSync(join(ws.path, 'setup-result'), 'utf8'), 'keep');
  } finally { f.close(); }
});

test('agent archive waits for active and queued turns, survives restart, and publishes durable completion', async () => {
  const f = fixture();
  try {
    const workerId = uuidv7();
    await f.registry.command({ action: 'create', repoId: 'repo', workerId });
    const active = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, repoId: 'repo', workerId, prompt: 'Archive when done' };
    const queued = { ...active, id: uuidv7(), prompt: 'Also preserve my changes' };
    f.store.accept(active); f.store.accept(queued);
    const request = { action: 'archive' as const, id: uuidv7(), repoId: 'repo', workerId };
    assert.equal(f.registry.requestLifecycle(request).state, 'waiting');
    assert.equal(f.registry.requestLifecycle({ ...request, id: uuidv7() }).id, request.id);
    assert.throws(() => f.registry.requestLifecycle({ ...request, action: 'delete' }), /different request/);
    await f.registry.processLifecycle();
    assert.equal(f.registry.list()[0]?.state, 'ready');
    f.store.append(active.id, { type: 'done', text: 'Archive requested' });
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    await restarted.processLifecycle();
    assert.equal(restarted.snapshot().operations?.[0]?.state, 'waiting');
    f.store.append(queued.id, { type: 'done', text: 'Finished' });
    const changes: string[] = [];
    const unsubscribe = restarted.subscribe(() => changes.push(restarted.snapshot().operations?.[0]?.state ?? ''));
    await restarted.processLifecycle();
    unsubscribe();
    assert.equal(existsSync(sessionWorktreePath('repo', f.base, workerId)), false);
    assert.equal(restarted.list()[0]?.state, 'archived');
    assert.equal(restarted.requestLifecycle(request).state, 'done');
    assert.ok(changes.includes('running')); assert.equal(changes.at(-1), 'done');
    assert.ok(restarted.snapshot().scope!.revision > 0);
    await restarted.command({ action: 'restore', repoId: 'repo', workerId });
    assert.equal(existsSync(sessionWorktreePath('repo', f.base, workerId)), true);
  } finally { f.close(); }
});

test('agent deletion preserves uncommitted work until a separate explicit force request', async () => {
  const f = fixture();
  try {
    const workerId = uuidv7();
    await f.registry.command({ action: 'create', repoId: 'repo', workerId });
    writeFileSync(join(sessionWorktreePath('repo', f.base, workerId), 'unsaved'), 'keep me');
    const request = { action: 'delete' as const, id: uuidv7(), repoId: 'repo', workerId };
    f.registry.requestLifecycle(request);
    await f.registry.processLifecycle();
    assert.equal(f.registry.list()[0]?.state, 'archived');
    assert.equal(f.registry.requestLifecycle(request).state, 'blocked');
    assert.match(f.registry.requestLifecycle(request).message, /uncommitted/);
    const confirmed = { ...request, id: uuidv7(), force: true };
    f.registry.requestLifecycle(confirmed);
    await f.registry.processLifecycle();
    assert.deepEqual(f.registry.list(), []);
    assert.equal(f.registry.requestLifecycle(confirmed).state, 'done');
    await assert.rejects(f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId, prompt: 'stale phone' }), /deleted/);
    await assert.rejects(f.registry.command({ action: 'import', repoId: 'repo', workerId, legacy: { messages: [] } }), /deleted/);
    assert.deepEqual(f.registry.list(), []);
  } finally { f.close(); }
});

test('failed archive keeps the worktree and a restart never replays a running archive hook', async () => {
  const f = fixture();
  try {
    const workerId = uuidv7();
    await f.registry.command({ action: 'create', repoId: 'repo', workerId });
    await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: [], archiveScript: 'exit 7' } });
    const request = { action: 'archive' as const, id: uuidv7(), repoId: 'repo', workerId };
    f.registry.requestLifecycle(request);
    await f.registry.processLifecycle();
    assert.equal(f.registry.requestLifecycle(request).state, 'failed');
    assert.equal(existsSync(sessionWorktreePath('repo', f.base, workerId)), true);
    const interrupted = { ...request, id: uuidv7() };
    const operation = f.registry.requestLifecycle(interrupted);
    f.store.set('worktree-operations', operation.id, { ...operation, state: 'running' });
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(restarted.requestLifecycle(interrupted).state, 'failed');
    assert.match(restarted.requestLifecycle(interrupted).message, /restarted/);
    await restarted.processLifecycle();
    assert.equal(restarted.list()[0]?.state, 'ready');
  } finally { f.close(); }
});

test('a long follow-up queue cannot hide the active turn and its pending approval', async () => {
  const f = fixture();
  try {
    const first = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const, repoId: 'repo', prompt: 'Active work', stream: true };
    f.store.accept(first);
    f.store.append(first.id, { type: 'approval_request', id: 'approval', toolName: 'Fixture approval', toolInput: {} });
    for (let index = 0; index < 15; index++) f.store.accept({ ...first, id: uuidv7(), prompt: `Follow-up ${index}`, afterRequestId: first.id });
    const history = await f.registry.command({ action: 'history', repoId: 'repo', checkout: true });
    assert.equal(history.runs?.length, 16);
    assert.equal(history.runs?.[0]?.requestId, first.id);
    assert.ok(history.runs?.[0]?.frames.some((frame) => frame.type === 'approval_request'));
    assert.ok(history.nextBefore);
    const older = await f.registry.command({ action: 'history', repoId: 'repo', checkout: true, before: history.nextBefore });
    assert.equal(older.runs?.length, 6, 'older pagination retains its existing boundary');
  } finally { f.close(); }
});

test('steering history retains acknowledgement boundaries across later output and retries', async () => {
  const f = fixture();
  try {
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const,
      repoId: 'repo', prompt: 'Start', stream: true };
    f.store.accept(request);
    const before = f.store.append(request.id, { type: 'delta', text: 'Before' });
    f.registry.recordOverviewSteering(request.id, 'correction', 'Change it');
    f.store.append(request.id, { type: 'delta', text: 'After' });
    f.registry.recordOverviewSteering(request.id, 'correction', 'Change it');
    const queued = { ...request, id: uuidv7(), prompt: 'Queued correction' };
    f.store.accept(queued);
    const boundary = f.store.status(request.id).maxSeq;
    f.registry.recordQueuedSteering(request.id, queued.id);
    f.store.append(request.id, { type: 'done', text: 'Finished' });
    f.registry.recordQueuedSteering(request.id, queued.id);
    const restored = new WorkspaceRegistry(f.store, f.repos, f.base);
    const history = await restored.command({ action: 'history', repoId: 'repo', checkout: true });
    assert.deepEqual(history.runs?.find(run => run.requestId === request.id)?.steering, [
      { id: 'correction', prompt: 'Change it', afterSeq: before.seq },
      { id: queued.id, prompt: 'Queued correction', afterSeq: boundary },
    ]);
  } finally { f.close(); }
});

test('message images survive history and steering without embedding bytes in history or crossing scope', async () => {
  const f = fixture();
  try {
    const image = { name: 'Screenshot.png', mediaType: 'image/png' as const, dataBase64: 'cGljdHVyZQ==' };
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const,
      repoId: 'repo', prompt: 'Please look at the attached images.', images: [image], imageOnly: true, stream: true };
    f.store.accept(request);
    f.store.append(request.id, { type: 'done', requestId: request.id, text: 'Seen.' });
    const correction = uuidv7();
    f.registry.recordOverviewSteering(request.id, correction, request.prompt, [image], true);
    const scope = { repoId: 'repo', checkout: true };
    const history = await f.registry.command({ action: 'history', ...scope });
    assert.equal(history.runs?.[0]?.imageCount, 1);
    assert.deepEqual(history.runs?.[0]?.imageNames, ['Screenshot.png']);
    assert.deepEqual(history.runs?.[0]?.steering?.[0]?.imageNames, ['Screenshot.png']);
    assert.equal(history.runs?.[0]?.imageOnly, true);
    assert.equal(history.runs?.[0]?.steering?.[0]?.imageCount, 1);
    assert.ok(!JSON.stringify(history).includes(image.dataBase64));
    for (const steeringId of [undefined, correction]) {
      const result = await f.registry.command({ action: 'message-image', ...scope, requestId: request.id, imageIndex: 0, steeringId });
      assert.equal(result.messageImage, 'data:image/png;base64,cGljdHVyZQ==');
    }
    await assert.rejects(f.registry.command({ action: 'message-image', ...scope, requestId: request.id, imageIndex: 1 }), /unavailable/);
    await assert.rejects(f.registry.command({ action: 'message-image', ...scope, requestId: request.id, imageIndex: 0, workerId: uuidv7() }), /unavailable/);
    await assert.rejects(f.registry.command({ action: 'message-image', ...scope, requestId: request.id, imageIndex: 0, steeringId: uuidv7() }), /unavailable/);
    await f.registry.command({ action: 'clear-history', ...scope });
    await assert.rejects(f.registry.command({ action: 'message-image', ...scope, requestId: request.id, imageIndex: 0 }), /cleared/);
  } finally { f.close(); }
});

test('delivery lookup distinguishes missing messages from durable receipts and validates conversation scope', async () => {
  const f = fixture();
  try {
    const id = uuidv7(), scope = { action: 'delivery-status' as const, repoId: 'repo', checkout: true, requestId: id };
    assert.deepEqual((await f.registry.command(scope)).delivery, { requestId: id, state: 'missing', revision: '0' });
    f.store.accept({ id, kind: 'code', senderKind: 'human', repoId: 'repo', mode: 'in-place', prompt: 'Work', stream: true, queue: true });
    assert.equal((await f.registry.command(scope)).delivery?.state, 'accepted');
    f.store.append(id, { type: 'done', text: 'Finished' });
    await f.registry.command({ action: 'clear-history', repoId: 'repo', checkout: true }, 'new-revision');
    assert.equal((await f.registry.command(scope)).delivery?.state, 'accepted');
    const other = uuidv7();
    f.store.accept({ id: other, kind: 'code', senderKind: 'human', repoId: 'other', mode: 'in-place', prompt: 'Private', stream: true });
    await assert.rejects(f.registry.command({ ...scope, requestId: other }), /another conversation/);
    const unknown = uuidv7(); f.store.append(unknown, { type: 'done', text: 'Legacy result' });
    assert.equal((await f.registry.command({ ...scope, requestId: unknown })).delivery?.state, 'unavailable');
  } finally { f.close(); }
});

test('delivery digest identifies the exact parsed request including attachment bytes', async () => {
  const f = fixture();
  try {
    const input = { prompt: 'Read this', mode: 'in-place', repoId: 'repo', kind: 'code', id: uuidv7(), queue: true, stream: true,
      files: [{ name: 'Report.pdf', mediaType: 'application/pdf', dataBase64: 'JVBERg==' }],
      images: [{ mediaType: 'image/png', dataBase64: 'aW1hZ2U=' }] };
    const request = CodeRequestSchema.parse(input);
    f.store.accept(request);
    const receipt = (await f.registry.command({ action: 'delivery-status', repoId: 'repo', checkout: true, requestId: request.id })).delivery!;
    const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(CodeRequestSchema.parse(value))).digest('hex');
    assert.equal(receipt.requestDigest, digest(input), 'schema parsing normalizes key order and sender defaults');
    assert.notEqual(receipt.requestDigest, digest({ ...input, prompt: 'Different work' }));
    assert.notEqual(receipt.requestDigest, digest({ ...input, files: [{ ...input.files[0], dataBase64: 'b3RoZXI=' }] }));
    assert.notEqual(receipt.requestDigest, digest({ ...input, images: [{ ...input.images[0], dataBase64: 'b3RoZXI=' }] }));
  } finally { f.close(); }
});

test('agent creation receipts reuse one worktree and publish normal workspace changes', async () => {
  const f = fixture();
  let changes = 0;
  const unsubscribe = f.registry.subscribe(() => changes++);
  try {
    const request = { action: 'create' as const, repoId: 'repo', workerId: uuidv7() };
    assert.equal(f.registry.requestCreation(request).state, 'creating');
    assert.equal(f.registry.requestCreation(request).state, 'creating');
    assert.throws(() => f.registry.requestCreation({ ...request, title: 'Changed' }), /original input/);
    for (let i = 0; i < 400 && f.registry.creations()[0]?.state === 'creating'; i++)
      await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.registry.requestCreation(request).state, 'ready');
    assert.equal(f.registry.list().length, 1);
    assert.equal(f.registry.list()[0]?.title, 'Worktree 1');
    assert.ok(changes > 0);
    assert.equal(f.registry.agentConversations()[0]?.started, false);
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(restarted.requestCreation(request).state, 'ready');
    assert.throws(() => restarted.requestCreation({ ...request, repoId: 'unconfigured' }), /repository/i);
    const interrupted = { ...request, workerId: uuidv7(), state: 'creating' };
    f.store.set('agent-worktree-creations', interrupted.workerId, interrupted);
    const recovered = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(recovered.requestCreation(interrupted).state, 'failed');
    assert.equal(f.registry.list().length, 1, 'restart never repeats uncertain setup');
  } finally { unsubscribe(); f.close(); }
});
