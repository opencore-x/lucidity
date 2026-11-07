import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { encodeSession } from '@lucidity/runtime';
import type { WorkspaceCommand } from '@lucidity/shared';
import { RuntimeStore } from '../runtimeStore.js';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { DesktopImporter } from './importer.js';
import { git } from './files.js';
import type { LegacyWorkspace } from './legacyProfile.js';

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'lucidity-import-'));
  const repo = path.join(root, 'repo'), oldTree = path.join(root, 'old-tree'), profile = path.join(root, 'workspaces.json');
  await mkdir(repo); await git(repo, ['init', '-b', 'main']);
  await git(repo, ['config', 'user.name', 'Fixture']); await git(repo, ['config', 'user.email', 'fixture@example.com']);
  await writeFile(path.join(repo, 'file.txt'), 'base'); await git(repo, ['add', '.']); await git(repo, ['commit', '-m', 'Initial']);
  await git(repo, ['worktree', 'add', '-b', 'legacy-desktop', oldTree, 'main']);
  await writeFile(path.join(oldTree, 'file.txt'), 'unsaved source work');
  const store = new RuntimeStore(path.join(root, 'runtime.sqlite'));
  const repos = () => [{ id: 'repo', path: repo }];
  const registry = new WorkspaceRegistry(store, repos, path.join(root, 'new-workers'));
  const importer = new DesktopImporter({ registry, store, repos, profiles: { default: profile } });
  const workspace: LegacyWorkspace = { id: randomUUID(), name: 'Old desktop work', path: oldTree, repoPath: repo,
    branch: 'legacy-desktop', isolated: true, provider: 'codex', model: 'recorded-model', runCommand: 'pnpm dev',
    sessions: { codex: encodeSession({ provider: 'codex', id: 'old-thread' }) }, status: 'idle',
    messages: [{ id: 'prompt', role: 'user', text: 'Original request', at: 1000 }, { id: 'answer', role: 'assistant', provider: 'codex', text: 'Original answer', at: 2000 }],
    queue: [{ id: 'unsent', text: 'Never execute this on import' }],
  };
  const write = () => writeFile(profile, JSON.stringify({ version: 1, workspaces: [workspace] })); await write();
  const selection = async (sessionPolicy: 'resume' | 'transcript' = 'resume'): Promise<WorkspaceCommand> => {
    const list = await importer.command({ action: 'desktop-import-list' }); const candidate = list.desktopImports![0]!;
    return { action: 'desktop-import', desktopImport: { profile: 'default', sourceId: candidate.sourceId, version: candidate.version, sessionPolicy } };
  };
  return { root, repo, oldTree, profile, store, registry, importer, workspace, write, selection,
    close: async () => { store.close(); await rm(root, { recursive: true, force: true }); } };
}

test('import preserves original files, branch and provider cwd and is idempotent across registry restart', async () => {
  const f = await fixture();
  try {
    const original = await readFile(f.profile);
    const command = await f.selection();
    const first = await f.importer.command(command), second = await f.importer.command(command);
    assert.deepEqual(second.desktopImportResult, first.desktopImportResult);
    const workerId = first.desktopImportResult!.workerId!;
    assert.equal(first.workers.length, 1);
    assert.equal(f.store.commands(first.workers[0]!.conversationId).length, 0, 'no executable request was imported');
    const restarted = new WorkspaceRegistry(f.store, () => [{ id: 'repo', path: f.repo }], path.join(f.root, 'new-workers'));
    const request = { id: uuidv7(), repoId: 'repo', workerId, prompt: 'Continue' };
    const workspace = await restarted.prepare(request);
    assert.equal(workspace.path, f.oldTree); assert.equal(workspace.branch, 'legacy-desktop');
    assert.equal(restarted.resume(request), f.workspace.sessions.codex);
    assert.equal((await readFile(f.profile)).equals(original), true);
    assert.equal(await readFile(path.join(f.oldTree, 'file.txt'), 'utf8'), 'unsaved source work');
    const history = await restarted.command({ action: 'history', repoId: 'repo', workerId });
    assert.equal(history.legacyMessages?.find((message) => message.role === 'lucid')?.text, 'Original answer');
    assert.ok(history.legacyMessages?.some((message) => message.text.includes('not queued for execution')));
    await restarted.command({ action: 'archive', repoId: 'repo', workerId });
    assert.equal(await readFile(path.join(f.oldTree, 'file.txt'), 'utf8'), 'unsaved source work');
    await restarted.command({ action: 'restore', repoId: 'repo', workerId });
    assert.equal((await restarted.prepare(request)).path, f.oldTree);
    assert.equal((await git(f.repo, ['worktree', 'list', '--porcelain'])).split('worktree ').length - 1, 2);
  } finally { await f.close(); }
});

test('missing provider memory requires explicit transcript continuation and never executes the old queue', async () => {
  const f = await fixture();
  try {
    f.workspace.sessions = {}; await f.write();
    const list = await f.importer.command({ action: 'desktop-import-list' });
    assert.equal(list.desktopImports![0]!.session, 'missing');
    await assert.rejects(f.importer.command(await f.selection()), /Choose transcript continuation/);
    const result = await f.importer.command(await f.selection('transcript'));
    const workerId = result.desktopImportResult!.workerId!;
    const request = { id: uuidv7(), repoId: 'repo', workerId, prompt: 'New instruction' };
    const fields = f.registry.continuationFields(request);
    assert.equal(fields.resume, undefined); assert.equal(fields.provider, 'codex');
    assert.match(fields.handoff!.transcript, /Original answer/);
    assert.equal(f.store.commands(result.workers[0]!.conversationId).length, 0);
    f.store.accept({ ...request, kind: 'code', stream: true, senderKind: 'human' });
    const resumed = encodeSession({ provider: 'codex', id: 'new-thread' });
    f.store.append(request.id, { type: 'done', text: 'New answer', sessionId: resumed });
    assert.deepEqual(f.registry.continuationFields({ ...request, id: uuidv7() }), { resume: resumed });
  } finally { await f.close(); }
});

test('changed source, wrong repository, missing files and unconfirmed active work fail without modifying the profile', async () => {
  const f = await fixture();
  try {
    const foreign = path.join(f.root, 'foreign'); await mkdir(foreign); await git(foreign, ['init', '-b', 'main']);
    f.workspace.path = foreign; await f.write();
    await assert.rejects(f.importer.command(await f.selection()), /different repository/);
    f.workspace.path = f.oldTree; await f.write();
    const old = await f.selection(); f.workspace.name = 'Changed'; await f.write();
    await assert.rejects(f.importer.command(old), /changed/);
    f.workspace.status = 'running'; await f.write();
    const active = await f.selection(); await assert.rejects(f.importer.command(active), /confirm it has stopped/);
    await f.importer.command({ ...active, desktopImport: { ...active.desktopImport!, confirmStopped: true } });
    f.workspace.name = 'Changed after import'; f.workspace.status = 'idle'; await f.write();
    const unchanged = await readFile(f.profile);
    await assert.rejects(f.importer.command(await f.selection()), /source changed after/);
    assert.equal((await readFile(f.profile)).equals(unchanged), true);
    await git(f.oldTree, ['switch', '-c', 'different-branch']);
    await assert.rejects(f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: f.registry.list()[0]!.workerId, prompt: 'Continue' }), /branch changed/);
    await rm(f.oldTree, { recursive: true });
    const list = await f.importer.command({ action: 'desktop-import-list' });
    assert.equal(list.desktopImports![0]!.state, 'unavailable');
    assert.equal((await readFile(f.profile)).equals(unchanged), true);
  } finally { await f.close(); }
});

test('Main import keeps the canonical conversation and an unreadable profile remains untouched', async () => {
  const f = await fixture();
  try {
    f.workspace.path = f.repo; f.workspace.branch = 'main'; f.workspace.isolated = false; await f.write();
    const current = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, repoId: 'repo', mode: 'in-place' as const, prompt: 'Current mobile conversation' };
    f.store.accept(current); f.store.append(current.id, { type: 'done', sessionId: 'canonical-mobile', text: 'Current answer' });
    const imported = await f.importer.command(await f.selection());
    assert.equal(imported.desktopImportResult!.checkout, true); assert.equal(imported.workers.length, 0);
    assert.equal(f.registry.resume(current), 'canonical-mobile');
    const history = await f.registry.command({ action: 'history', repoId: 'repo', checkout: true });
    assert.equal(history.runs![0]!.prompt, current.prompt); assert.equal(history.legacyMessages![0]!.text, 'Original request');
    await writeFile(f.profile, 'broken json');
    const result = await f.importer.command({ action: 'desktop-import-list' });
    assert.equal(result.desktopImportErrors!.length, 1);
    assert.equal(await readFile(f.profile, 'utf8'), 'broken json');
  } finally { await f.close(); }
});


test('explicit transcript import after clearing Main uses the new conversation boundary', async () => {
  const f = await fixture();
  try {
    f.workspace.path = f.repo; f.workspace.branch = 'main'; f.workspace.isolated = false; f.workspace.sessions = {}; await f.write();
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, repoId: 'repo', mode: 'in-place' as const, prompt: 'Old conversation' };
    f.store.accept(request); f.store.append(request.id, { type: 'done', sessionId: 'old-session' });
    await f.registry.command({ action: 'clear-history', repoId: 'repo', checkout: true, revision: '0' }, 'clear-import-test');
    await f.importer.command(await f.selection('transcript'));
    const fields = f.registry.continuationFields({ ...request, id: uuidv7() });
    assert.equal(fields.resume, undefined); assert.equal(fields.provider, 'codex');
    assert.match(fields.handoff!.transcript, /Original answer/);
  } finally { await f.close(); }
});
