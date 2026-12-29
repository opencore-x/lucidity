import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CodeRequestSchema, WorkspaceCommandSchema, WorkspaceSnapshotSchema, type CodeRequest, type WorkerWorkspace } from '@lucidity/shared';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { RuntimeStore } from '../runtimeStore.js';
import { WorkspaceRegistry, nextPortBlock, nextWorkerTitle } from './workspaceRegistry.js';
import { ensureWorkspace, sessionWorktreePath, workspaceBase, unmergedArchivedWork } from './worktree.js';
import { WorkspaceOverviews } from './workspaceOverview.js';
import { overviewEntry } from './overviewSources.js';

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

test('a Code activity label checks the worker scope without resolving sessions', () => {
  const root = mkdtempSync(join(tmpdir(), 'lucid-workspace-label-'));
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  try {
    let allow = true;
    const registry = new WorkspaceRegistry(store, () => allow ? [{ id: 'repo', path: root }] : []);
    const id = uuidv7();
    store.set('workers', id, { workerId: id, repoId: 'repo', title: 'Fixture worktree' });
    store.latestSession = () => assert.fail('an activity label must not read history');
    assert.equal(registry.workerTitle('repo', id), 'Fixture worktree');
    assert.equal(registry.workerTitle('other', id), undefined);
    assert.equal(registry.workerTitle('repo', uuidv7()), undefined);
    assert.equal(registry.workerTitle('repo'), undefined);
    allow = false;
    assert.equal(registry.workerTitle('repo', id), undefined);
  } finally {
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('desktop navigation publishes known repositories including Main-only and persists an explicit close', async () => {
  const f = fixture();
  try {
    const scope = { computerId: 'mac-mini', accountKey: 'owner' };
    const registry = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, scope);
    const updates: string[][] = [];
    registry.subscribe(() => { updates.push(registry.snapshot().desktopOpenRepos!); });
    const list = () => registry.command({ action: 'list' });
    const publish = (openRepos: string[]) => registry.command({ action: 'list', desktopNavigation: { computerId: 'mac-mini', openRepos } });
    assert.equal((await list()).desktopOpenRepos, undefined);
    const opened = WorkspaceSnapshotSchema.parse(await publish(['repo', 'repo', 'unknown']));
    assert.deepEqual(opened.desktopOpenRepos, ['repo']);
    assert.deepEqual(opened.openedCheckouts, []);
    assert.deepEqual(opened.workers, []);
    assert.equal(opened.runs, undefined);
    assert.deepEqual((await publish(['repo'])).scope, opened.scope);
    assert.equal(registry.snapshot('repo').desktopOpenRepos, undefined);
    await assert.rejects(registry.command({ action: 'list', desktopNavigation: { computerId: 'other-mac', openRepos: [] } }), /paired computer changed/);
    assert.deepEqual((await list()).desktopOpenRepos, ['repo']);
    assert.equal(new WorkspaceRegistry(f.store, f.repos, f.base, undefined, { ...scope, accountKey: 'different' }).snapshot().desktopOpenRepos, undefined);
    assert.equal(new WorkspaceRegistry(f.store, f.repos, f.base, undefined, { ...scope, computerId: 'macbook' }).snapshot().desktopOpenRepos, undefined);

    await publish([]);
    const reopened = new WorkspaceRegistry(f.store, f.repos, f.base, undefined, scope);
    assert.deepEqual(reopened.snapshot().desktopOpenRepos, []);
    assert.deepEqual(updates, [['repo'], []]);
  } finally { f.close(); }
});

test('history carries agent attribution without classifying human text as a handoff', async () => {
  const f = fixture();
  try {
    const base = { kind: 'code' as const, mode: 'in-place' as const, repoId: 'repo', stream: true,
      prompt: 'Agent message from "Main" in "repo". Canonical execution instructions.' };
    const agentMessage = { sourceId: 'a'.repeat(64), targetId: 'b'.repeat(64), message: 'Review the change.',
      dispatch: { at: '2026-11-13', source: { title: 'Main checkout', conversationId: 'source' },
        target: { title: 'Worker', conversationId: 'target', revision: 'revision' }, resolved: null } };
    const agentId = uuidv7(), oldId = uuidv7(), humanId = uuidv7();
    f.store.accept({ ...base, id: agentId, senderKind: 'agent', agentMessage });
    f.store.accept({ ...base, id: oldId, senderKind: 'agent', agentMessage: { ...agentMessage, dispatch: undefined } });
    f.store.accept({ ...base, id: humanId, senderKind: 'human' });
    const runs = (await f.registry.command({ action: 'history', repoId: 'repo', checkout: true })).runs!;
    assert.deepEqual(runs.find(run => run.requestId === agentId)?.agentHandoff,
      { sender: 'Main checkout', message: 'Review the change.', sourceConversationId: 'source' });
    assert.equal(runs.find(run => run.requestId === oldId)?.agentHandoff?.sender, 'Another agent');
    assert.equal(runs.find(run => run.requestId === oldId)?.agentHandoff?.sourceConversationId, undefined);
    assert.equal(runs.find(run => run.requestId === humanId)?.agentHandoff, undefined);
    assert.equal(runs.find(run => run.requestId === agentId)?.prompt, base.prompt);
    assert.equal(f.store.command(agentId)?.kind, 'code');
  } finally { f.close(); }
});

test('queued agent steering restores trusted attribution after restart and history parsing', async () => {
  const f = fixture();
  try {
    const active = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const,
      mode: 'in-place' as const, repoId: 'repo', stream: true, prompt: 'Current work' };
    const owner = { id: uuidv7(), name: 'Fixture owner', handle: 'fixture', avatarUrl: 'https://example.com/avatar.png' };
    const agentMessage = { sourceId: 'a'.repeat(64), targetId: 'b'.repeat(64), message: 'Review the shared task sidebar.',
      dispatch: { at: '2026-11-20', source: { title: 'Desktop Chat', conversationId: '["code","repo","worker"]' },
        target: { title: 'Main', conversationId: 'target', revision: 'revision' }, owner, resolved: null } };
    const queued = { ...active, id: uuidv7(), senderKind: 'agent' as const,
      prompt: 'Canonical execution instructions', agentMessage };
    f.store.accept(active);
    const before = f.store.append(active.id, { type: 'delta', text: 'Before' });
    f.store.accept(queued);
    f.registry.recordQueuedSteering(active.id, queued.id);
    f.store.append(queued.id, { type: 'cancelled', queueAction: 'steer' });
    f.store.append(active.id, { type: 'done', text: 'After' });
    const restored = new WorkspaceRegistry(f.store, f.repos, f.base);
    const history = WorkspaceSnapshotSchema.parse(await restored.command({ action: 'history', repoId: 'repo', checkout: true }));
    assert.deepEqual(history.runs?.find(run => run.requestId === active.id)?.steering, [{
      id: queued.id, prompt: queued.prompt, afterSeq: before.seq,
      agentHandoff: { sender: 'Desktop Chat', message: agentMessage.message, sourceConversationId: agentMessage.dispatch.source.conversationId, owner },
    }]);
    const saved = f.store.command(queued.id);
    assert.equal(saved?.kind === 'code' ? saved.prompt : undefined, queued.prompt);
  } finally { f.close(); }
});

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

function titleTurn(f: ReturnType<typeof fixture>, workerId?: string) {
  const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, repoId: 'repo', workerId,
    ...(workerId ? {} : { mode: 'in-place' as const }), prompt: 'Fix billing errors', stream: true };
  f.store.accept(request);
  return request;
}
function finishTitleTurn(f: ReturnType<typeof fixture>, request: ReturnType<typeof titleTurn>, success = true) {
  f.store.append(request.id, success ? { type: 'done', text: 'Billing fixed.' } : { type: 'error', message: 'Interrupted' });
  f.registry.refreshOverview(request);
}

/** Seed an old handoff that predates ownership checks to exercise defensive title handling. */
function acceptLegacyHandoff(store: RuntimeStore, request: ReturnType<typeof CodeRequestSchema.parse>) {
  const admit = store.onCodeAdmission;
  store.onCodeAdmission = undefined;
  try { store.accept(request); } finally { store.onCodeAdmission = admit; }
}

test('parent rename records the assignment from the trusted root of a tracked or untracked handoff', async () => {
  const f = fixture();
  try {
    const repoId = 'repo';
    const parent = await f.registry.create(repoId, uuidv7());
    const worker = await f.registry.create(repoId, uuidv7());
    const { workerId, conversationId } = worker;
    f.registry.orchestration.select(parent, 'orchestrator');
    f.registry.orchestration.assign(worker, false, { workerId: parent.workerId, revision: '0' });
    let registry = f.registry;
    const rename = (title: string) => registry.renameWorker({ ...parent, revision: '0' }, {
      repoId, workerId, title, titleVersion: registry.agentConversations().find(row => row.workerId === workerId)!.titleVersion!,
    });
    const handoff = (id: string, rootId: string, taskId?: string, sourceConversationId = parent.conversationId) => {
      const request: ReturnType<typeof CodeRequestSchema.parse> = { id, kind: 'code', repoId, workerId, senderKind: 'agent', prompt: 'Continue the assignment', agentMessage: {
        sourceId: 'a'.repeat(64), targetId: 'b'.repeat(64), message: 'Continue the assignment',
        context: taskId ? { taskId } : undefined,
        dispatch: { at: '2026-12-23', chain: { id: rootId, round: rootId === id ? 1 : 2 },
          source: { title: 'Orchestrator', conversationId: sourceConversationId,
            revision: '0', scope: { repoId, workerId: parent.workerId, mode: 'worktree' } },
          target: { title: worker.title, conversationId, revision: '0' }, resolved: null },
      } };
      if (sourceConversationId === parent.conversationId) f.store.accept(request);
      else acceptLegacyHandoff(f.store, request);
      f.store.set('agent-current-turn', conversationId, id);
    };
    const savedAssignment = () => f.store.get<{ titleAssignment?: string }>('workers', workerId)?.titleAssignment;
    const trackedTask = uuidv7();
    for (const [taskId, title] of [[trackedTask, 'Check permissions'], [undefined, 'Improve contrast']] as const) {
      const root = uuidv7(), review = uuidv7();
      handoff(root, root, taskId);
      f.store.append(root, { type: 'error', message: 'Interrupted' });
      // A later handoff can omit the task or supply a different one. The exchange root decides.
      handoff(review, root, uuidv7());
      rename(title);
      const assignment = taskId ? `task:${taskId}` : `exchange:${root}`;
      assert.equal(savedAssignment(), assignment);
      assert.throws(() => registry.suggestTitle(review, 'Late suggestion'), /named this Worker during this turn/);
      f.store.append(review, { type: 'error', message: 'Interrupted again' });
      registry = new WorkspaceRegistry(f.store, f.repos, f.base);
      assert.equal(registry.list(repoId).find(row => row.workerId === workerId)?.title, title);
      assert.equal(savedAssignment(), assignment);
      assert.doesNotMatch(JSON.stringify(registry.snapshot(repoId)), /titleAssignment/);
    }
    const previousAssignment = savedAssignment();
    const wrongRoot = uuidv7();
    handoff(wrongRoot, wrongRoot, uuidv7(), 'unrelated-parent');
    handoff(uuidv7(), wrongRoot);
    rename('Review contrast');
    assert.equal(savedAssignment(), previousAssignment, 'an unrelated exchange root cannot replace the verified assignment');
  } finally { f.close(); }
});

test('orchestrator titles follow the current peers and preserve the underlying task name', async () => {
  const f = fixture();
  try {
    const first = await f.registry.create('repo', uuidv7(), 'First task');
    const second = await f.registry.create('repo', uuidv7(), 'Other task');
    const title = (id: string) => f.registry.snapshot().workers.find(w => w.workerId === id)?.title;
    f.registry.orchestration.select(first, 'orchestrator');
    assert.equal(title(first.workerId), 'Orchestrator');
    assert.equal(title(second.workerId), 'Other task');
    f.registry.orchestration.select(second, 'orchestrator');
    assert.equal(title(first.workerId), 'Orchestrator 1');
    assert.equal(title(second.workerId), 'Orchestrator 2');
    assert.equal(f.registry.agentConversations().find(row => row.workerId === second.workerId)?.title, 'Orchestrator 2');
    f.registry.orchestration.select(first, 'direct');
    assert.equal(title(first.workerId), 'First task');
    assert.equal(title(second.workerId), 'Orchestrator');
  } finally { f.close(); }
});

test('reserved titles follow the current role in history, lists and agent discovery', async () => {
  const f = fixture();
  try {
    const repoId = 'repo';
    const legacy = await f.registry.create(repoId, uuidv7(), 'Orchestrator 2');
    const orphan = await f.registry.create(repoId, uuidv7(), 'Orchestrator');
    f.store.set('code-orchestration', orphan.conversationId, { mode: 'worker', parent: 'retired', parentRevision: '0' });
    const history = (workerId: string) => f.registry.command({ action: 'history', repoId, workerId });
    const expectedTitle = (worker: WorkerWorkspace) => worker.workerId === legacy.workerId ? legacy.shortName : orphan.shortName;
    for (const worker of f.registry.snapshot().workers) assert.equal(worker.title, expectedTitle(worker));
    assert.deepEqual(f.registry.toolRecords().worktrees.map(worker => worker.title).sort(), [legacy.shortName, orphan.shortName].sort());
    assert.equal((await history(orphan.workerId)).workers[0]?.title, orphan.shortName);
    assert.equal(f.registry.agentConversations().find(row => row.workerId === orphan.workerId)?.title, orphan.shortName);
    f.registry.orchestration.select(legacy, 'orchestrator');
    assert.equal((await history(legacy.workerId)).workers[0]?.title, 'Orchestrator');
    f.registry.orchestration.select(legacy, 'direct');
    assert.equal((await history(legacy.workerId)).workers[0]?.title, legacy.shortName);
    assert.equal(f.store.get<WorkerWorkspace>('workers', legacy.workerId)?.title, 'Orchestrator 2');
    const rename = (title: string) => f.registry.command({ action: 'rename', repoId, workerId: orphan.workerId, title });
    await assert.rejects(rename('Orchestrator 3'), /reserved/);
    await assert.rejects(rename('repo / Orchestrator'), /reserved/);
    assert.equal((await rename('Orchestrator handoff notes')).workers.find(w => w.workerId === orphan.workerId)?.title,
      'Orchestrator handoff notes');
  } finally { f.close(); }
});

test('agent suggestions stay private, name once after context, and refresh without inference', async () => {
  const f = fixture();
  try {
    const worker = await f.registry.create('repo', uuidv7());
    f.registry.orchestration.select(worker, 'direct');
    const refresh = () => f.registry.command({ action: 'refresh-title', repoId: 'repo', workerId: worker.workerId });
    await assert.rejects(refresh(), /No name suggestion/);
    for (let i = 0; i < 3; i++) {
      const request = titleTurn(f, worker.workerId);
      f.registry.suggestTitle(request.id, 'Fix billing errors');
      assert.equal(f.registry.list()[0]!.title, worker.shortName);
      assert.ok(!JSON.stringify(f.registry.snapshot()).includes('TitleSuggestion'));
      assert.ok(!JSON.stringify(f.registry.snapshot()).includes('titleSuggestion'));
      finishTitleTurn(f, request);
      assert.equal(f.registry.list()[0]!.title, i === 2 ? 'Fix billing errors' : worker.shortName);
    }
    const later = titleTurn(f, worker.workerId);
    f.registry.suggestTitle(later.id, 'Add deployment checks');
    finishTitleTurn(f, later);
    assert.equal(f.registry.list()[0]!.title, 'Fix billing errors', 'generated name remains stable');
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal((await restarted.command({ action: 'refresh-title', repoId: 'repo', workerId: worker.workerId })).workers[0]!.title, 'Add deployment checks');
    await restarted.command({ action: 'refresh-title', repoId: 'repo', workerId: worker.workerId });
    assert.equal(f.store.completedText(worker.conversationId).length, 4, 'refresh adds no chat turn');
    assert.ok(f.store.read(later.id).frames.every(frame => !JSON.stringify(frame).includes('Add deployment checks')));
  } finally { f.close(); }
});

test('reused Workers rename once per assignment after a successful reply', async () => {
  const f = fixture();
  try {
    const repoId = 'repo';
    const parent = await f.registry.create(repoId, uuidv7());
    const worker = await f.registry.create(repoId, uuidv7());
    f.registry.orchestration.select(parent, 'orchestrator');
    f.registry.orchestration.assign(worker, false, { workerId: parent.workerId, revision: '0' });
    const taskId = uuidv7();
    let registry = f.registry;
    const label = () => registry.list().find(row => row.workerId === worker.workerId)!;
    const handoff = (options: { taskId?: string; from?: string; previous?: CodeRequest } = {}) => {
      const id = uuidv7();
      const chain = options.previous?.agentMessage?.dispatch?.chain;
      const request = CodeRequestSchema.parse({ id, kind: 'code', repoId, workerId: worker.workerId,
        senderKind: 'agent', prompt: 'Assignment brief', agentMessage: {
          sourceId: 'a'.repeat(64), targetId: 'b'.repeat(64), message: 'Assignment brief',
          context: options.taskId ? { taskId: options.taskId } : undefined,
          dispatch: { at: '2026-12-23', chain: { id: chain?.id ?? id, round: chain ? chain.round + 1 : 1 },
            source: { title: 'Orchestrator', conversationId: options.from ?? parent.conversationId,
              revision: '0', scope: { repoId, workerId: parent.workerId, mode: 'worktree' } },
            target: { title: worker.title, conversationId: worker.conversationId, revision: '0' }, resolved: null },
        } });
      if (options.from) acceptLegacyHandoff(f.store, request);
      else f.store.accept(request);
      return request;
    };
    const finish = (request: CodeRequest, title: string, success = true) => {
      registry.suggestTitle(request.id, title);
      f.store.append(request.id, success ? { type: 'done', text: 'Completed.' } : { type: 'error', message: 'Interrupted' });
      registry.refreshOverview(request);
    };
    const first = handoff({ taskId });
    finish(first, 'Repair billing');
    assert.equal(label().title, worker.shortName);
    // An interrupted first attempt leaves the existing name until a reply succeeds.
    const second = handoff();
    finish(second, 'Add release checks', false);
    assert.equal(label().title, worker.shortName);
    const retry = handoff({ previous: second });
    registry.suggestTitle(retry.id, 'Add release checks');
    assert.equal(label().title, worker.shortName);
    f.store.append(retry.id, { type: 'done', text: 'Release checks added.' });
    registry = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(label().title, 'Add release checks');
    assert.equal(label().branch, worker.branch);
    assert.equal(label().conversationId, worker.conversationId);
    assert.equal(label().shortName, worker.shortName);
    assert.ok(!JSON.stringify(registry.snapshot()).includes('titleAssignment'));
    finish(handoff({ previous: retry }), 'Review release checks');
    assert.equal(label().title, 'Add release checks');
    finish(handoff({ from: 'another orchestrator' }), 'Review other code');
    assert.equal(label().title, 'Add release checks');

    const nextTask = uuidv7();
    finish(handoff({ taskId: nextTask }), 'Clean up imports');
    assert.equal(label().title, 'Clean up imports');
    finish(handoff({ taskId: nextTask }), 'Review import changes');
    assert.equal(label().title, 'Clean up imports');
    await registry.command({ action: 'rename', repoId, workerId: worker.workerId, title: 'My worker' });
    finish(handoff(), 'Add more tests');
    assert.equal(label().title, 'My worker');
  } finally { f.close(); }
});

test('suggestions preserve manual names and reject interrupted, stale and unavailable turns', async () => {
  const f = fixture();
  try {
    const worker = await f.registry.create('repo', uuidv7(), 'Doctor');
    f.registry.orchestration.select(worker, 'direct');
    const refresh = () => f.registry.command({ action: 'refresh-title', repoId: 'repo', workerId: worker.workerId });
    const request = titleTurn(f, worker.workerId);
    f.registry.suggestTitle(request.id, 'Diagnose Activity');
    await assert.rejects(refresh(), /No name suggestion/, 'in-progress suggestions stay pending');
    await f.registry.command({ action: 'rename', repoId: 'repo', workerId: worker.workerId, title: 'My Doctor' });
    finishTitleTurn(f, request);
    await assert.rejects(refresh(), /No name suggestion/, 'a manual rename invalidates a pending suggestion');
    assert.equal(f.registry.list()[0]!.title, 'My Doctor');
    assert.throws(() => f.registry.suggestTitle(request.id, 'Late title'), /current worktree turn/);
    const failed = titleTurn(f, worker.workerId);
    f.registry.suggestTitle(failed.id, 'Failed suggestion');
    finishTitleTurn(f, failed, false);
    await assert.rejects(refresh(), /No name suggestion/);
    for (let i = 0; i < 3; i++) {
      const next = titleTurn(f, worker.workerId); f.registry.suggestTitle(next.id, 'Diagnose Activity'); finishTitleTurn(f, next);
    }
    assert.equal(f.registry.list()[0]!.title, 'My Doctor', 'automatic naming cannot change manual names');
    await refresh();
    assert.equal(f.registry.list()[0]!.title, 'Diagnose Activity', 'explicit refresh applies the saved suggestion');
    const main = titleTurn(f);
    assert.throws(() => f.registry.suggestTitle(main.id, 'Main title'), /current worktree turn/);
    assert.throws(() => f.registry.suggestTitle(uuidv7(), 'Missing turn'), /current worktree turn/);
    const hidden = titleTurn(f, worker.workerId);
    f.store.set('memory-hidden-conversations', worker.conversationId, true);
    assert.throws(() => f.registry.suggestTitle(hidden.id, 'Hidden task'), /current worktree turn/);
    await assert.rejects(refresh(), /unavailable/);
    f.store.delete('memory-hidden-conversations', worker.conversationId);
    f.store.set('workers', worker.workerId, { ...f.store.get<object>('workers', worker.workerId), state: 'archived' });
    assert.throws(() => f.registry.suggestTitle(hidden.id, 'Archived task'), /current worktree turn/);
    await assert.rejects(refresh(), /unavailable/);
  } finally { f.close(); }
});

test('restart recovers only completed suggestions without starting a model', async () => {
  const f = fixture();
  try {
    const worker = await f.registry.create('repo', uuidv7());
    f.registry.orchestration.select(worker, 'direct');
    const request = titleTurn(f, worker.workerId);
    f.registry.suggestTitle(request.id, 'Repair account sync');
    f.store.append(request.id, { type: 'done', text: 'Sync repaired.' });
    const restarted = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal((await restarted.command({ action: 'refresh-title', repoId: 'repo', workerId: worker.workerId })).workers[0]!.title, 'Repair account sync');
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

test('overviews use completed history, accepted corrections and the current Main revision', async () => {
  const f = fixture();
  const overviews = new WorkspaceOverviews(f.store);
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
    const context = registry.summaryMetadata({ action: 'summary-context', requestId: request.id }) as { revision: string; entries: Array<{ text: string }> };
    assert.deepEqual(context.entries.map(e => e.text), ['Improve the toast', 'Keep the height']);
    registry.summaryMetadata({ action: 'update-summary', requestId: request.id, revision: context.revision,
      update: { title: 'Main work', summary: 'You are discussing the toast.', topics: [
        { id: null, mergedFrom: [], title: 'Toast', summary: 'Keep its height.', sources: ['s0', 's1'],
          decisions: [{ text: 'Keep the height.', sources: ['s1'], completionSources: [] }] }] } });
    f.store.append(request.id, { type: 'done', text: 'Spacing changed.' });
    assert.throws(() => registry.summaryMetadata({ action: 'summary-context', requestId: request.id }), /current coding turn/);
    f.store.accept({ ...request, id: uuidv7(), workerId: uuidv7(), prompt: 'Other worktree' });
    const restored = new WorkspaceRegistry(f.store, f.repos, f.base, new WorkspaceOverviews(f.store));
    assert.equal(restored.overview({ repoId: 'repo' }).overviewState?.status, 'ready', 'a completed suggestion publishes after restart');
    registry.refreshOverview(request);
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
  } finally { f.close(); }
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

test('a local repository without commits can archive and restore an empty worker', async () => {
  const f = fixture();
  try {
    const repo = join(f.root, 'local');
    git(f.root, 'init', '-b', 'main', repo);
    git(repo, 'config', 'user.name', 'test');
    git(repo, 'config', 'user.email', 'test@example.com');
    const registry = new WorkspaceRegistry(f.store, () => [{ id: 'local', path: repo }], f.base);
    const workerId = uuidv7(), scope = { repoId: 'local', workerId };
    const worker = await registry.create('local', workerId);
    assert.equal(worker.state, 'ready');
    await registry.command({ action: 'archive', ...scope });
    assert.deepEqual(await unmergedArchivedWork(repo, workerId, worker.branch!), { commits: 0, uncommitted: false });
    await registry.command({ action: 'restore', ...scope });
    assert.equal(git(sessionWorktreePath('local', f.base, workerId), 'branch', '--show-current'), worker.branch);
    assert.equal(git(repo, 'for-each-ref', 'refs/heads'), '');
  } finally { f.close(); }
});

test('empty origin starts an independent worktree and protects drafts before the first commit', async () => {
  const f = fixture();
  try {
    const remote = join(f.root, 'empty.git'), repo = join(f.root, 'empty');
    git(f.root, 'init', '--bare', '-b', 'main', remote);
    git(f.root, 'clone', remote, repo);
    git(repo, 'config', 'user.name', 'test');
    git(repo, 'config', 'user.email', 'test@example.com');
    writeFileSync(join(repo, 'private'), 'main only');
    git(repo, 'add', 'private');
    const registry = new WorkspaceRegistry(f.store, () => [{ id: 'empty', path: repo }], f.base);
    const workerId = uuidv7(), scope = { repoId: 'empty', workerId };
    const worker = await registry.create('empty', workerId);
    assert.equal(worker.state, 'ready');
    assert.equal(worker.baseSha, undefined);
    const path = sessionWorktreePath('empty', f.base, workerId);
    assert.equal(git(path, 'branch', '--show-current'), worker.branch);
    assert.equal(existsSync(join(path, 'private')), false);
    assert.equal(git(repo, 'for-each-ref', 'refs/heads'), '');
    assert.equal(git(repo, 'diff', '--cached', '--name-only'), 'private');
    writeFileSync(join(path, 'draft'), 'work in progress');
    await registry.command({ action: 'archive', ...scope });
    assert.deepEqual(await unmergedArchivedWork(repo, workerId, worker.branch!), { commits: 0, uncommitted: true });
    git(repo, 'commit', '-qm', 'local first commit');
    assert.deepEqual(await workspaceBase(repo), { ref: 'HEAD', sha: git(repo, 'rev-parse', 'HEAD') });
    await registry.command({ action: 'restore', ...scope });
    assert.equal(readFileSync(join(path, 'draft'), 'utf8'), 'work in progress');
    assert.equal(existsSync(join(path, 'private')), false);
    git(path, 'add', 'draft');
    git(path, 'commit', '-qm', 'first worker commit');
    assert.equal(git(path, 'rev-list', '--count', 'HEAD'), '1');
    assert.equal(git(remote, 'for-each-ref', 'refs/heads'), '');
  } finally { f.close(); }
});

test('missing remote HEAD uses a sole branch but never guesses among multiple branches', async () => {
  const f = fixture();
  try {
    git(f.remote, 'symbolic-ref', 'HEAD', 'refs/heads/missing');
    const sha = git(f.remote, 'rev-parse', 'main');
    assert.deepEqual(await workspaceBase(f.repo), { ref: 'origin/main', sha });
    git(f.remote, 'branch', 'release', 'main');
    await assert.rejects(workspaceBase(f.repo), /Choose a base branch/);
    assert.deepEqual(await workspaceBase(f.repo, 'release'), { ref: 'origin/release', sha });
    await assert.rejects(workspaceBase(f.repo, 'typo'));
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

test('new workers use the current remote default even when the local default points elsewhere', async () => {
  const f = fixture();
  try {
    git(f.remote, 'checkout', '-qb', 'dev');
    writeFileSync(join(f.remote, 'dev-only'), 'new default');
    git(f.remote, 'add', '.'); git(f.remote, 'commit', '-qm', 'new default');
    assert.equal(git(f.repo, 'symbolic-ref', 'refs/remotes/origin/HEAD'), 'refs/remotes/origin/main');
    const workerId = uuidv7();
    const worker = await f.registry.create('repo', workerId);
    assert.equal(worker.baseRef, 'origin/dev');
    assert.equal(worker.baseSha, git(f.remote, 'rev-parse', 'HEAD'));
    assert.equal(readFileSync(join(sessionWorktreePath('repo', f.base, workerId), 'dev-only'), 'utf8'), 'new default');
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
      const updates: Array<{ revision: number; state: WorkerWorkspace['state']; setup?: string; error?: string }> = [];
      const unsubscribe = f.registry.subscribe(() => {
        const snapshot = f.registry.snapshot();
        const worker = snapshot.workers.find(w => w.workerId === workerId);
        if (worker) updates.push({ revision: snapshot.scope!.revision, state: worker.state, setup: worker.setup, error: worker.error });
      });
      try {
        const worker = await f.registry.create('repo', workerId);
        assert.equal(worker.historyEmpty, true);
        assert.equal(updates.find(update => update.state === 'ready')?.setup, 'running');
        await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId, prompt: 'work' });
        const running = updates.find(update => update.setup === 'running');
        assert.ok(running, 'subscribers see setup start without another request');
        const settled = updates.at(-1)!;
        assert.equal(settled.setup, failed ? 'failed' : undefined);
        assert.ok(settled.revision > running.revision, 'the final push supersedes the running state');
        if (failed) assert.match(settled.error!, /fixture-setup-failed/);
        f.store.accept({ id: uuidv7(), kind: 'code', senderKind: 'human', repoId: 'repo', workerId, prompt: 'fixture turn' });
        assert.equal(f.registry.snapshot('repo').workers.find(w => w.workerId === workerId)?.historyEmpty, undefined);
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

test('a running archive hook leaves other worktrees free to create and archive', async () => {
  const f = fixture();
  const release = join(f.repo, 'release-hook');
  let sweep: Promise<void> | undefined;
  try {
    const repoId = 'repo', workerId = uuidv7();
    await f.registry.create(repoId, workerId);
    const path = sessionWorktreePath(repoId, f.base, workerId);
    await f.registry.command({ action: 'save-settings', repoId, settings: {
      copy: [], archiveScript: 'touch hook-started; for i in $(seq 1 200); do [ ! -f "$LUCIDITY_ROOT_PATH/release-hook" ] || exit 0; sleep 0.05; done; exit 1',
    } });
    const request = { action: 'archive' as const, id: uuidv7(), repoId, workerId };
    f.registry.requestLifecycle(request);
    sweep = f.registry.processLifecycle();
    for (let i = 0; i < 200 && !existsSync(join(path, 'hook-started')); i++)
      await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(existsSync(join(path, 'hook-started')));
    assert.throws(() => f.registry.editorWorkspace({ repoId, workerId }), /not ready for editing/);

    await f.registry.command({ action: 'save-settings', repoId, settings: { copy: [] } });
    const otherId = uuidv7();
    await f.registry.create(repoId, otherId);
    const other = { ...request, id: uuidv7(), workerId: otherId };
    f.registry.requestLifecycle(other);
    await f.registry.processLifecycle();
    assert.equal(f.registry.requestLifecycle(other).state, 'done');
    assert.equal(existsSync(sessionWorktreePath(repoId, f.base, otherId)), false);
    assert.equal(f.registry.requestLifecycle(request).state, 'running');
    assert.ok(existsSync(path));

    writeFileSync(release, '');
    await sweep;
    assert.equal(f.registry.requestLifecycle(request).state, 'done');
    assert.equal(existsSync(path), false);
    await f.registry.command({ action: 'restore', repoId, workerId });
    assert.ok(existsSync(join(path, 'hook-started')));
  } finally {
    writeFileSync(release, '');
    await sweep;
    f.close();
  }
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

test('history retains uploaded document names without their bytes or temporary paths', async () => {
  const f = fixture();
  try {
    const file = { fileId: uuidv7(), name: 'Models.ppt', mediaType: 'application/vnd.ms-powerpoint', size: 11 * 1024 * 1024, md5: 'a'.repeat(32) };
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const,
      repoId: 'repo', prompt: 'Read the presentation', uploadedFiles: [file.fileId], stream: true };
    f.store.accept(request, undefined, undefined, [file]);
    f.store.append(request.id, { type: 'done', requestId: request.id, text: 'Read.' });
    const history = await f.registry.command({ action: 'history', repoId: 'repo', checkout: true });
    assert.deepEqual(history.runs?.[0]?.fileNames, ['Models.ppt']);
    assert.ok(!JSON.stringify(history).includes(file.fileId));
    assert.ok(!JSON.stringify(history).includes(file.md5));
  } finally { f.close(); }
});

for (const uploaded of [false, true]) test(`${uploaded ? 'Uploaded' : 'Inline'} message images survive history and steering without embedding bytes in history or crossing scope`, async () => {
  const f = fixture();
  try {
    const image = { name: 'Screenshot.png', mediaType: 'image/png' as const, dataBase64: 'cGljdHVyZQ==' };
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const,
      repoId: 'repo', prompt: 'Please look at the attached images.', ...(uploaded ? { uploadedImages: [uuidv7()] } : { images: [image] }), imageOnly: true, stream: true };
    f.store.accept(request, undefined, uploaded ? [image] : undefined);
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

test('replies resolve exact saved text and images, preserve IDs, and reject changed or cleared scope', async () => {
  const f = fixture();
  try {
    const image = { name: 'Original.png', mediaType: 'image/png' as const, dataBase64: 'aGVsbG8=' };
    const original = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const,
      repoId: 'repo', mode: 'in-place' as const, prompt: 'Explain the screenshot', images: [image], stream: true };
    f.store.accept(original);
    f.store.append(original.id, { type: 'delta', text: 'Before the correction.' });
    const steeringId = uuidv7();
    f.registry.recordOverviewSteering(original.id, steeringId, 'The correction', [image]);
    f.store.append(original.id, { type: 'done', text: 'Final answer.' });
    const scope = { repoId: 'repo', checkout: true };
    for (const [messageId, expected, imageCount] of [
      [`${original.id}:user`, original.prompt, 1], [`${steeringId}:user`, 'The correction', 1],
      [`${original.id}:reply`, 'Final answer.', 0], [`${original.id}:before:${steeringId}`, 'Before the correction.', 0],
    ] as const) {
      const result = (await f.registry.command({ action: 'message-source', ...scope, messageId })).sourceResult!;
      assert.equal(result.status, 'available');
      if (result.status !== 'available') throw new Error('Missing source');
      const reply = CodeRequestSchema.parse({ ...original, id: uuidv7(), images: undefined, prompt: 'Explain this', replyTo: result.source });
      const context = f.registry.replyContext(reply);
      assert.ok(context.text.includes(expected));
      assert.deepEqual(context.images, imageCount ? [image] : []);
      assert.throws(() => f.registry.replyContext({ ...reply, replyTo: { ...result.source, revision: 'f'.repeat(64) } }), /changed/);
      assert.throws(() => f.registry.replyContext({ ...reply, replyTo: { ...result.source, conversationId: 'another' } }), /no longer available/);
      assert.throws(() => f.registry.replyContext({ ...reply, workerId: uuidv7() }), /not registered/);
      f.store.accept(reply);
      f.store.append(reply.id, { type: 'done', text: 'Explained.' });
      const runs = (await f.registry.command({ action: 'history', ...scope })).runs!;
      assert.deepEqual(runs.find(run => run.requestId === reply.id)?.replyTo, result.source);
    }
    const source = (await f.registry.command({ action: 'message-source', ...scope, messageId: `${original.id}:user` })).sourceResult!;
    assert.equal(source.status, 'available');
    await f.registry.command({ action: 'clear-history', ...scope });
    if (source.status === 'available') assert.throws(() => f.registry.replyContext({ ...original, replyTo: source.source }), /no longer available/);
    assert.equal((await f.registry.command({ action: 'message-source', ...scope, messageId: `${original.id}:user` })).sourceResult?.status, 'unavailable');
  } finally { f.close(); }
});


test('replying to interrupted assistant output references the displayed text rather than the terminal error', async () => {
  const f = fixture();
  try {
    const original = titleTurn(f);
    f.store.append(original.id, { type: 'delta', text: 'The investigation found an invalid path.' });
    f.store.append(original.id, { type: 'error', message: 'Provider disconnected' });
    const result = (await f.registry.command({ action: 'message-source', repoId: 'repo', checkout: true,
      messageId: `${original.id}:reply` })).sourceResult!;
    assert.equal(result.status, 'available');
    if (result.status !== 'available') throw new Error('Missing source');
    assert.equal(result.text, 'The investigation found an invalid path.');
    assert.ok(f.registry.replyContext({ ...original, replyTo: result.source }).text.includes(result.text));
    assert.ok(!f.registry.replyContext({ ...original, replyTo: result.source }).text.includes('Provider disconnected'));
  } finally { f.close(); }
});


test('pasted text is paged from saved attachments and stays inside its conversation', async () => {
  const f = fixture();
  try {
    const text = 'Original pasted line 🌿\n'.repeat(4000) + 'Last line';
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const,
      repoId: 'repo', prompt: 'Please read the attached files.', stream: true,
      files: [{ name: `Pasted text (${text.length} characters).txt`, mediaType: 'text/plain', dataBase64: Buffer.from(text).toString('base64') },
        { name: 'ordinary.txt', mediaType: 'text/plain', dataBase64: 'aGVsbG8=' }] };
    f.store.accept(request);
    f.store.append(request.id, { type: 'done', requestId: request.id, text: 'Read.' });
    const scope = { action: 'pasted-text' as const, repoId: 'repo', checkout: true, requestId: request.id, fileIndex: 0 };
    const history = await f.registry.command({ action: 'history', repoId: 'repo', checkout: true });
    assert.ok(!JSON.stringify(history).includes('Original pasted line'));
    let restored = '', offset = 0;
    do {
      const page = (await f.registry.command({ ...scope, textOffset: offset, textLimit: 32_000 })).pastedText!;
      restored += page.text;
      if (page.nextOffset === undefined) break;
      assert.ok(page.nextOffset > offset);
      offset = page.nextOffset;
    } while (true);
    assert.equal(restored, text);
    await assert.rejects(f.registry.command({ ...scope, fileIndex: 1 }), /unavailable/);
    await assert.rejects(f.registry.command({ ...scope, fileIndex: 5 }), /unavailable/);
    await assert.rejects(f.registry.command({ ...scope, workerId: uuidv7() }), /unavailable/);
    await assert.rejects(f.registry.command({ ...scope, checkout: false }), /unavailable/);
    await assert.rejects(f.registry.command({ ...scope, steeringId: uuidv7() }), /unavailable/);
    await f.registry.command({ action: 'clear-history', repoId: 'repo', checkout: true });
    await assert.rejects(f.registry.command(scope), /cleared/);
  } finally { f.close(); }
});


test('plan tools bind to the active turn and push revisions; Main clear isolates the plan', async () => {
  const f = fixture();
  try {
    const request = { id: uuidv7(), senderKind: 'human' as const, kind: 'code' as const, mode: 'in-place' as const, repoId: 'repo',
      prompt: 'Keep a checklist for this change', stream: true };
    f.store.accept(request);
    let events = 0; f.registry.subscribe(() => events++);
    const update = { mutationId: uuidv7(), revision: 0, title: 'Change', request: request.prompt,
      upsert: [{ id: 'one', text: 'Build it' }] };
    assert.throws(() => f.registry.planMetadata({ action: 'update-plan', requestId: request.id, update: { ...update, request: 'A made up human instruction' } }), /explicit human/);
    f.registry.planMetadata({ action: 'update-plan', requestId: request.id, update });
    assert.equal(events, 1);
    assert.equal(f.registry.snapshot().planRevisions?.[0]?.revision, 1);
    assert.match(f.registry.planContext(request), /Build it/);
    assert.equal(f.registry.overview({ repoId: 'repo' }).overviewState?.plan?.title, 'Change');
    assert.throws(() => f.registry.planMetadata({ action: 'plan-context', requestId: request.id, workerId: uuidv7() }), /unrecognized/i);
    f.store.append(request.id, { type: 'done', text: 'Saved' });
    assert.throws(() => f.registry.planMetadata({ action: 'plan-context', requestId: request.id }), /current coding turn/);
    await f.registry.command({ action: 'clear-history', repoId: 'repo', checkout: true });
    assert.equal(f.registry.overview({ repoId: 'repo' }).overviewState?.plan, null);
    assert.equal(f.registry.snapshot().planRevisions?.length, 0);
  } finally { f.close(); }
});

test('steering attachments live in the steering entry and follow deletions of the parent run', async () => {
  const f = fixture();
  try {
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, mode: 'in-place' as const, repoId: 'repo', prompt: 'Build it', stream: true };
    const attachment = { id: '0192f3a0-0000-7000-8000-000000000001', name: 'Mock.png', mediaType: 'image/png', size: 8, sha256: 'a'.repeat(64), origin: 'upload' as const };
    f.store.accept(request);
    f.registry.recordOverviewSteering(request.id, 'with-mock', 'Match this', undefined, undefined, [attachment]);
    const history = WorkspaceSnapshotSchema.parse(await f.registry.command({ action: 'history', repoId: 'repo', checkout: true }));
    const steering = history.runs!.find(run => run.requestId === request.id)!.steering!;
    assert.deepEqual(steering.map(item => [item.id, item.attachments]), [['with-mock', [attachment]]]);
    f.store.markAttachmentDeleted(attachment.id, [request.id]);
    const after = WorkspaceSnapshotSchema.parse(await f.registry.command({ action: 'history', repoId: 'repo', checkout: true }));
    assert.equal(after.runs!.find(run => run.requestId === request.id)!.steering![0]!.attachments![0]!.deleted, true);
  } finally { f.close(); }
});

test('Main defaults to Orchestrator even when a manual Agent worktree starts first', async () => {
  const f = fixture();
  try {
    const workerId = uuidv7(), repoId = 'repo';
    const worker = await f.registry.create(repoId, workerId);
    const main = { repoId, checkout: true };
    await f.registry.command({ action: 'history', ...main, open: true });
    assert.deepEqual(f.registry.snapshot().orchestration?.map(({ mode, pending }) => [mode, pending]),
      [['orchestrator', true], ['direct', undefined]]);
    const first = CodeRequestSchema.parse({ id: uuidv7(), kind: 'code', repoId, workerId, prompt: 'hello', queue: true });
    const revisions: number[] = [];
    f.registry.subscribe(() => revisions.push(f.registry.snapshot().scope!.revision));
    f.store.accept(first, { request: first, state: 'queued' });
    assert.equal(f.store.accept(first).duplicate, true);
    assert.equal(revisions.length, 0);
    assert.equal(f.store.get('code-orchestration-started', repoId), undefined);
    const firstMain = CodeRequestSchema.parse({ id: uuidv7(), kind: 'code', repoId, mode: 'in-place', prompt: 'coordinate', queue: true });
    f.store.accept(firstMain, { request: firstMain, state: 'queued' });
    assert.equal(f.store.accept(firstMain).duplicate, true);
    assert.equal(revisions.length, 1);
    assert.equal(f.store.get('code-orchestration-started', repoId), true);
    const snapshot = WorkspaceSnapshotSchema.parse(f.registry.snapshot());
    assert.deepEqual(snapshot.orchestration?.map(({ mode, pending }) => [mode, pending]),
      [['orchestrator', undefined], ['direct', undefined]]);
    const change = { action: 'set-orchestration-mode' as const, repoId, workerId, orchestrationMode: 'direct' as const, revision: '0' };
    await assert.rejects(f.registry.command(change), /queued/);
    f.store.append(first.id, { type: 'done', text: 'ok' });
    await assert.rejects(f.registry.command({ ...change, revision: 'wrong' }), /changed/);
    await assert.rejects(f.registry.command({ ...change, checkout: true }), /one conversation/);
    await f.registry.command(change);
    const restored = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(restored.orchestration.view(worker).mode, 'direct');
    assert.equal(restored.orchestration.view(main).mode, 'orchestrator');
    assert.equal(restored.orchestration.view({ repoId: 'other' }).pending, true);
  } finally { f.close(); }
});

test('sidebar creation saves the role before the first message and never moves it', async () => {
  const f = fixture();
  try {
    const repoId = 'repo';
    const conversation = (workerId?: string) => JSON.stringify(['code', repoId, workerId ?? 'in-place']);
    const create = (workerId: string, extra: Record<string, unknown>) =>
      f.registry.command(WorkspaceCommandSchema.parse({ action: 'create-role', repoId, workerId, ...extra }));
    const lead = uuidv7();
    let snapshot = await create(lead, { orchestrationMode: 'orchestrator' });
    assert.deepEqual(snapshot.orchestration?.find(role => role.workerId === lead), { repoId, workerId: lead, mode: 'orchestrator' });
    assert.equal(snapshot.workers.find(worker => worker.workerId === lead)?.title, 'Orchestrator');
    assert.equal(f.store.lastCommand(conversation(lead)), undefined, 'creation does not start a turn');
    await create(lead, { orchestrationMode: 'orchestrator' });
    assert.equal(f.registry.snapshot().workers.length, 1, 'repeating an uncertain creation is harmless');

    const worker = uuidv7();
    snapshot = await create(worker, { orchestrationParent: { workerId: lead, revision: '0' } });
    assert.deepEqual(snapshot.orchestration?.find(role => role.workerId === worker), { repoId, workerId: worker, mode: 'worker', parentWorkerId: lead });
    assert.equal(f.store.lastCommand(conversation(worker)), undefined);
    await create(worker, { orchestrationParent: { workerId: lead, revision: '0' } });
    await assert.rejects(create(worker, { orchestrationMode: 'orchestrator' }), /different role/);

    f.registry.orchestration.select({ repoId }, 'orchestrator');
    await assert.rejects(create(worker, { orchestrationParent: { revision: '0' } }), /different role/, 'a Worker never moves to another parent');
    const mainWorker = uuidv7();
    await create(mainWorker, { orchestrationParent: { revision: '0' } });
    assert.deepEqual(f.registry.orchestration.view({ repoId, workerId: mainWorker }), { repoId, workerId: mainWorker, mode: 'worker', parentWorkerId: undefined });

    const refused = async (parent: Record<string, unknown>, pattern: RegExp) => {
      const id = uuidv7();
      await assert.rejects(create(id, { orchestrationParent: parent }), pattern);
      assert.equal(f.store.get('workers', id), undefined, 'a refused Worker leaves no worktree');
    };
    await refused({ revision: 'cleared' }, /changed/);
    await refused({ workerId: worker, revision: '0' }, /changed/);
    const agent = (await f.registry.create(repoId, uuidv7())).workerId;
    await refused({ workerId: agent, revision: '0' }, /changed/);
    await refused({ workerId: uuidv7(), revision: '0' }, /changed/);
    const elsewhere = uuidv7();
    f.store.set('workers', elsewhere, { workerId: elsewhere, repoId: 'other', state: 'ready' });
    f.store.set('code-orchestration', JSON.stringify(['code', 'other', elsewhere]), { mode: 'orchestrator' });
    await refused({ workerId: elsewhere, revision: '0' }, /changed/);
    f.store.delete('workers', elsewhere);
    await assert.rejects(create(agent, { orchestrationMode: 'orchestrator' }), /already exists/, 'an existing Agent is not adopted');
    assert.equal(f.registry.orchestration.view({ repoId, workerId: agent }).mode, 'direct');

    const otherLead = uuidv7();
    await create(otherLead, { orchestrationMode: 'orchestrator' });
    const handoff = { id: uuidv7(), kind: 'code', repoId, workerId: worker, prompt: 'take this', senderKind: 'agent',
      agentMessage: { dispatch: { source: { revision: '0', scope: { repoId, workerId: otherLead }, conversationId: conversation(otherLead) } } } };
    assert.throws(() => f.store.accept(handoff as never), /belongs to/);
    assert.equal(f.store.command(handoff.id), undefined);
    const human = CodeRequestSchema.parse({ id: uuidv7(), kind: 'code', repoId, workerId: worker, prompt: 'start here' });
    f.store.accept(human, { request: human, state: 'queued' });
    assert.equal(f.store.get('code-orchestration-started', repoId), undefined);
    const restored = new WorkspaceRegistry(f.store, f.repos, f.base);
    assert.equal(restored.orchestration.view({ repoId, workerId: worker }).parentWorkerId, lead, 'the parent survives a restart and later handoffs');
    assert.equal(restored.orchestration.view({ repoId, workerId: lead }).mode, 'orchestrator');
  } finally { f.close(); }
});

test('a parent cannot change while its sidebar Worker is still being created', async () => {
  const f = fixture();
  try {
    const repoId = 'repo';
    const create = (workerId: string, extra: Record<string, unknown>) =>
      f.registry.command(WorkspaceCommandSchema.parse({ action: 'create-role', repoId, workerId, ...extra }));
    const lead = uuidv7();
    await create(lead, { orchestrationMode: 'orchestrator' });
    f.registry.orchestration.select({ repoId }, 'orchestrator');
    // Holding the repository lane pauses creation after intake, where its Git work would run.
    let release!: () => void;
    const hold = () => f.registry.withEditorWorkspace({ repoId, checkout: true }, () => new Promise<void>(resolve => { release = resolve; }));
    let held = hold();
    const child = uuidv7();
    const creating = create(child, { orchestrationParent: { workerId: lead, revision: '0' } });
    const mainChild = uuidv7();
    const creatingMain = create(mainChild, { orchestrationParent: { revision: '0' } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.registry.orchestration.view({ repoId, workerId: child }).parentWorkerId, lead, 'the role is in place before the worktree');
    await assert.rejects(f.registry.command({ action: 'set-orchestration-mode', repoId, workerId: lead, revision: '0', orchestrationMode: 'direct' }), /still being created/);
    await assert.rejects(f.registry.command({ action: 'archive', repoId, workerId: lead }), /still being created/);
    await assert.rejects(f.registry.command({ action: 'restore', repoId, workerId: lead }), /still being created/);
    await assert.rejects(f.registry.command({ action: 'clear-history', repoId, checkout: true, revision: '0' }), /still being created/);
    await assert.rejects(f.registry.command({ action: 'set-orchestration-mode', repoId, checkout: true, revision: '0', orchestrationMode: 'direct' }), /still being created/);
    const archive = { action: 'archive' as const, id: uuidv7(), repoId, workerId: lead };
    f.registry.requestLifecycle(archive);
    await f.registry.processLifecycle();
    assert.equal(f.registry.snapshot().operations?.find(op => op.id === archive.id)?.state, 'waiting', 'an agent archive waits for the Worker');
    release(); await held;
    await creating; await creatingMain;
    const roles = f.registry.snapshot(repoId).orchestration;
    assert.deepEqual(roles?.find(role => role.workerId === child), { repoId, workerId: child, mode: 'worker', parentWorkerId: lead });
    assert.deepEqual(roles?.find(role => role.workerId === mainChild), { repoId, workerId: mainChild, mode: 'worker', parentWorkerId: undefined });
    assert.equal(f.store.lastCommand(JSON.stringify(['code', repoId, child])), undefined, 'creation still starts no turn');

    // A parent that changes after creation finished releases its Worker as a standalone Agent.
    // Neither a new Main conversation nor a later Orchestrator adopts it.
    await f.registry.command({ action: 'clear-history', repoId, checkout: true, revision: '0' });
    assert.equal(f.registry.orchestration.view({ repoId, workerId: mainChild }).mode, 'direct');
    await f.registry.processLifecycle();
    assert.equal(f.registry.snapshot().operations?.find(op => op.id === archive.id)?.state, 'done');
    assert.equal(f.registry.orchestration.view({ repoId, workerId: child }).mode, 'direct');
    await assert.rejects(create(child, { orchestrationParent: { workerId: lead, revision: '0' } }), /kept as an Agent/);

    // A restart forgets the in-flight claim, so creation checks the parent again before it answers.
    const next = uuidv7();
    await create(next, { orchestrationMode: 'orchestrator' });
    held = hold();
    const late = uuidv7();
    const lateCreation = create(late, { orchestrationParent: { workerId: next, revision: '0' } });
    await new Promise(resolve => setImmediate(resolve));
    f.store.set('code-orchestration', JSON.stringify(['code', repoId, next]), { mode: 'direct' });
    release(); await held;
    await assert.rejects(lateCreation, /kept as an Agent/);
    await assert.rejects(create(late, { orchestrationParent: { workerId: next, revision: '0' } }), /kept as an Agent/);
    assert.equal(f.registry.list(repoId).filter(worker => worker.workerId === late).length, 1, 'a retry never duplicates it');
    assert.equal(f.registry.orchestration.view({ repoId, workerId: late }).mode, 'direct');
  } finally { f.close(); }
});

test('create-role commands name exactly one role', () => {
  const base = { action: 'create-role', repoId: 'repo', workerId: uuidv7() };
  assert.equal(WorkspaceCommandSchema.safeParse({ ...base, orchestrationMode: 'orchestrator' }).success, true);
  assert.equal(WorkspaceCommandSchema.safeParse({ ...base, orchestrationParent: { revision: '0' } }).success, true);
  assert.equal(WorkspaceCommandSchema.safeParse(base).success, false);
  assert.equal(WorkspaceCommandSchema.safeParse({ ...base, orchestrationMode: 'direct' }).success, false);
  assert.equal(WorkspaceCommandSchema.safeParse({ ...base, orchestrationMode: 'orchestrator', orchestrationParent: { revision: '0' } }).success, false);
  assert.equal(WorkspaceCommandSchema.safeParse({ ...base, action: 'create', orchestrationParent: { revision: '0' } }).success, false);
});

test('previous first-conversation choices keep their roles', async () => {
  const f = fixture();
  try {
    const worktree = await f.registry.create('repo', uuidv7());
    f.registry.orchestration.select(worktree, 'orchestrator');
    f.store.set('code-orchestration-started', 'repo', true);
    const restored = new WorkspaceRegistry(f.store, f.repos, f.base);
    titleTurn(f);
    assert.equal(restored.orchestration.view({ repoId: 'repo' }).mode, 'direct');
    assert.equal(restored.orchestration.view(worktree).mode, 'orchestrator');
  } finally { f.close(); }
});

test('an explicit direct first chat stays direct and synthetic messages never take the default', async () => {
  const f = fixture();
  try {
    const repoId = 'repo', mode = 'in-place';
    const first = CodeRequestSchema.parse({ kind: 'code', id: uuidv7(), repoId, mode, prompt: 'hello' });
    f.store.accept({ ...first, id: uuidv7(), senderKind: 'agent', scheduledTaskId: uuidv7() });
    assert.equal(f.registry.orchestration.view(first).pending, true);
    await assert.rejects(f.registry.command({ action: 'set-orchestration-mode', repoId, checkout: true, revision: '0' }), /one conversation/);
    const scheduled = f.store.lastCommand(JSON.stringify(['code', repoId, mode]))!;
    f.store.append(scheduled, { type: 'done', text: 'ok' });
    await f.registry.command({ action: 'set-orchestration-mode', checkout: true, repoId, revision: '0', orchestrationMode: 'direct' });
    f.store.accept(first);
    assert.equal(f.registry.orchestration.view(first).mode, 'direct');
    assert.equal(f.registry.orchestration.view({ repoId, workerId: uuidv7() }).mode, 'direct');
  } finally { f.close(); }
});

test('an automation result shows in the chosen chat without becoming a message or a turn', async () => {
  const f = fixture();
  try {
    const workerId = uuidv7();
    await f.registry.command({ action: 'create', repoId: 'repo', workerId });
    const turn = { id: uuidv7(), kind: 'code' as const, mode: 'in-place' as const, senderKind: 'human' as const, repoId: 'repo', prompt: 'Watch the disk' };
    f.store.accept(turn);
    const post = { runId: uuidv7(), name: 'Low disk', text: 'Build caches use most of the space.' };
    assert.equal(f.registry.postAutomation({ repoId: 'repo' }, post).status, 'waiting');
    assert.equal((await f.registry.command({ action: 'history', repoId: 'repo', checkout: true })).runs?.length, 1);
    f.store.append(turn.id, { type: 'done', text: 'I will.' });
    assert.equal(f.registry.postAutomation({ repoId: 'repo' }, post).status, 'posted');
    assert.equal(f.registry.postAutomation({ repoId: 'repo' }, post).status, 'posted');

    const history = WorkspaceSnapshotSchema.parse(await f.registry.command({ action: 'history', repoId: 'repo', checkout: true }));
    const [asked, result, ...rest] = history.runs!;
    assert.equal(asked!.requestId, turn.id);
    assert.deepEqual(rest, []);
    assert.equal(result!.prompt, '');
    assert.equal(result!.terminated, true);
    assert.deepEqual(result!.linkedCompletion, { handoffId: post.runId });
    assert.match(String((result!.frames[0] as { text?: unknown }).text), /^Automation · Low disk\n\nBuild caches/);
    // Nothing was queued or started for it.
    assert.equal(f.store.unfinished(JSON.stringify(['code', 'repo', 'in-place'])), false);
    assert.equal(f.store.command(result!.requestId), undefined);
    assert.deepEqual(f.registry.snapshot().automationPosts, [{ repoId: 'repo', workerId: undefined, runId: post.runId }]);

    assert.equal(f.registry.postAutomation({ repoId: 'repo', workerId }, post).status, 'posted');
    assert.equal((await f.registry.command({ action: 'history', repoId: 'repo', workerId })).runs?.length, 1);
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId });
    assert.deepEqual(f.registry.postAutomation({ repoId: 'repo', workerId }, { ...post, runId: uuidv7() }),
      { status: 'skipped', detail: 'That chat is archived.' });
    assert.equal(f.registry.postAutomation({ repoId: 'gone' }, post).status, 'skipped');
  } finally { f.close(); }
});

test('a result that was waiting for a chat is dropped once that chat has been cleared', async () => {
  const f = fixture();
  try {
    const turn = { id: uuidv7(), kind: 'code' as const, mode: 'in-place' as const, senderKind: 'human' as const, repoId: 'repo', prompt: 'Watch' };
    f.store.accept(turn);
    const post = { runId: uuidv7(), name: 'Low disk', text: 'Full.' };
    assert.equal(f.registry.postAutomation({ repoId: 'repo' }, post).status, 'waiting');
    f.store.append(turn.id, { type: 'done', text: 'Done.' });
    await f.registry.command({ action: 'clear-history', repoId: 'repo', checkout: true, revision: '0' });
    assert.deepEqual(f.registry.postAutomation({ repoId: 'repo' }, post), { status: 'skipped', detail: 'That chat was cleared.' });
    assert.deepEqual((await f.registry.command({ action: 'history', repoId: 'repo', checkout: true })).runs, []);
  } finally { f.close(); }
});
