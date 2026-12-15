import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import type { IPty } from 'node-pty';
import type { ImagePreview, WorkspaceIOCommand, ShellCommand } from '@lucidity/shared';
import { RuntimeStore } from '../runtimeStore.js';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import { LaneQueue } from '../queue.js';
import { WorkspaceEditor } from './service.js';
import { WorkspaceTerminals } from './terminals.js';
import { git } from './files.js';
import type { Changes, FileContent, FileDiff, SaveResult } from './types.js';

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'lucidity-editor-'));
  const remote = path.join(root, 'remote'), repo = path.join(root, 'repo');
  await mkdir(remote); await git(remote, ['init', '-b', 'main']);
  await git(remote, ['config', 'user.name', 'Fixture']); await git(remote, ['config', 'user.email', 'fixture@example.com']);
  await writeFile(path.join(remote, 'file.txt'), 'original'); await git(remote, ['add', '.']); await git(remote, ['commit', '-m', 'Initial']);
  await git(root, ['clone', remote, repo]);
  await git(repo, ['config', 'user.name', 'Fixture']); await git(repo, ['config', 'user.email', 'fixture@example.com']);
  const store = new RuntimeStore(path.join(root, 'runtime.sqlite'));
  const registry = new WorkspaceRegistry(store, () => [{ id: 'repo', path: repo }], path.join(root, 'workers'));
  let allowInPlace = true, exit: ((event: { exitCode: number }) => void) | undefined;
  const terminals = new WorkspaceTerminals({ spawn: () => ({
    onData: () => {}, onExit: (callback: typeof exit) => { exit = callback; },
    write: (text: string) => { if (text === 'exit\r') exit?.({ exitCode: 0 }); }, resize: () => {}, kill: () => exit?.({ exitCode: 0 }),
  } as unknown as IPty) });
  const editor = new WorkspaceEditor({ directory: path.join(root, 'editor'), registry, store, lanes: new LaneQueue(), allowInPlace: () => allowInPlace, terminals });
  const main = { repoId: 'repo', checkout: true };
  const call = (operation: WorkspaceIOCommand['operation'], scope = main as Pick<WorkspaceIOCommand, 'repoId' | 'checkout' | 'workerId'>) => editor.command({ ...scope, operation });
  return { root, repo, store, registry, editor, call, disableMain: () => { allowInPlace = false; },
    close: async () => { editor.close(); store.close(); await rm(root, { recursive: true, force: true }); } };
}

test('remote editor resolves registered scopes, checks saves and enforces Main permissions', async () => {
  const f = await fixture();
  try {
    const original = await f.call({ action: 'read', path: 'file.txt' }) as FileContent;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64');
    await writeFile(path.join(f.repo, 'photo.png'), png);
    const image = await f.call({ action: 'read', format: 'image', path: 'photo.png' }) as ImagePreview;
    assert.equal(image.dataUrl, `data:image/png;base64,${png.toString('base64')}`);
    const results = await Promise.all(['one', 'two'].map((text) => f.call({ action: 'save', path: 'file.txt', text, version: original.version }) as Promise<SaveResult>));
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(await readFile(path.join(f.repo, 'file.txt'), 'utf8'), 'one');
    await assert.rejects(f.call({ action: 'read', path: 'file.txt' }, { repoId: '/etc', checkout: true }), /not available/);
    await assert.rejects(f.call({ action: 'read', path: 'file.txt' }, { repoId: 'repo', workerId: uuidv7() }), /not ready/);
    f.disableMain();
    assert.equal((await f.call({ action: 'read', path: 'file.txt' }) as FileContent).text, 'one');
    await assert.rejects(f.call({ action: 'createFile', path: 'denied.txt' }), /disabled/);
    await assert.rejects(f.call({ action: 'createFolder', path: 'denied' }), /disabled/);
    const workerId = uuidv7(); await f.registry.command({ action: 'create', repoId: 'repo', workerId, title: 'Worker' });
    const scope = { repoId: 'repo', workerId };
    assert.equal((await f.call({ action: 'read', path: 'file.txt' }, scope) as FileContent).text, 'original');
    await f.call({ action: 'createFile', path: 'new.txt' }, scope);
    await f.call({ action: 'createFolder', path: 'empty' }, scope);
    assert.ok((await f.call({ action: 'files' }, scope) as { directories: string[] }).directories.includes('empty'));
    await assert.rejects(f.call({ action: 'read', path: 'new.txt' }), /ENOENT/);
    const request = { id: uuidv7(), kind: 'code' as const, senderKind: 'human' as const, repoId: 'repo', workerId, prompt: 'Working', stream: true };
    f.store.accept(request);
    await assert.rejects(f.call({ action: 'commit', message: 'Changed', files: ['new.txt'] }, scope), /active and queued/);
    f.store.append(request.id, { type: 'done', text: 'Finished' });
    await f.call({ action: 'commit', message: 'Changed', files: ['new.txt'] }, scope);
    assert.match(await git(f.registry.editorWorkspace(scope).path, ['log', '-1', '--format=%s']), /Changed/);
  } finally { await f.close(); }
});

test('Changes keeps committed worktree edits reviewable separately from local edits', async () => {
  const f = await fixture();
  try {
    const scope = { repoId: 'repo', workerId: uuidv7() };
    await f.registry.command({ action: 'create', ...scope, title: 'Review' });
    const root = f.registry.editorWorkspace(scope).path;
    const file = 'CLAUDE.md';
    await writeFile(path.join(root, file), 'Instructions');
    await git(root, ['add', file]);
    await git(root, ['commit', '-m', 'Document']);
    const changes = await f.call({ action: 'changes' }, scope) as Changes;
    assert.deepEqual(changes.files, []);
    assert.deepEqual(changes.committed?.files.map(change => change.path), [file]);
    assert.equal((await f.call({ action: 'changes' }) as Changes).committed, undefined);
    await writeFile(path.join(root, file), 'Draft');
    const saved = await f.call({ action: 'diff', path: file, committed: true }, scope) as FileDiff;
    assert.equal(saved.before, '');
    assert.equal(saved.after, 'Instructions');
    const draft = await f.call({ action: 'diff', path: file }, scope) as FileDiff;
    assert.equal(draft.before, 'Instructions');
    assert.equal(draft.after, 'Draft');
    await git(root, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    assert.equal((await f.call({ action: 'changes' }, scope) as Changes).committed, undefined);
  } finally { await f.close(); }
});

test('worktree lifetime waits for editor operations and active terminals, including queued archives', async () => {
  const f = await fixture();
  try {
    const workerId = uuidv7(), scope = { repoId: 'repo', workerId };
    await f.registry.command({ action: 'create', ...scope, title: 'Terminal worker' });
    let release!: () => void, started!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const held = f.registry.withEditorWorkspace(scope, async () => { started(); await new Promise<void>((resolve) => { release = resolve; }); });
    await entered;
    let archived = false;
    const archive = f.registry.command({ action: 'archive', ...scope }).then(() => { archived = true; });
    await new Promise((resolve) => setImmediate(resolve)); assert.equal(archived, false);
    release(); await held; await archive;
    await f.registry.command({ action: 'restore', ...scope });
    const opened = await f.call({ action: 'terminalOpen', kind: 'shell', cols: 80, rows: 24 }, scope) as { generation: string };
    await assert.rejects(f.registry.command({ action: 'archive', ...scope }), /terminal/);
    const operation = f.registry.requestLifecycle({ action: 'archive', id: uuidv7(), ...scope });
    await f.registry.processLifecycle();
    assert.equal(f.registry.snapshot().operations?.find((item) => item.id === operation.id)?.state, 'waiting');
    await f.call({ action: 'terminalWrite', kind: 'shell', generation: opened.generation, data: 'exit\r' }, scope);
    await f.registry.processLifecycle();
    assert.equal(f.registry.snapshot().operations?.find((item) => item.id === operation.id)?.state, 'done');
    await assert.rejects(f.call({ action: 'read', path: 'file.txt' }, scope), /not ready/);
  } finally { await f.close(); }
});

test('shell commands respect Main editing permission and block archive until stopped', { skip: process.platform === 'win32' }, async () => {
  const f = await fixture();
  try {
    f.disableMain();
    await assert.rejects(f.call({ action: 'shellStart', id: uuidv7(), command: 'echo denied' }), /disabled/);
    const workerId = uuidv7(), scope = { repoId: 'repo', workerId };
    await f.registry.command({ action: 'create', ...scope, title: 'Shell worker' });
    const id = uuidv7();
    await f.call({ action: 'shellStart', id, command: 'sleep 30' }, scope);
    await assert.rejects(f.registry.command({ action: 'archive', ...scope }), /terminal/);
    await f.call({ action: 'shellStop', id }, scope);
    for (let i = 0; i < 500; i++) {
      const commands = await f.call({ action: 'shellList' }, scope) as ShellCommand[];
      if (commands[0]!.state === 'cancelled') break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal((await f.call({ action: 'shellList' }, scope) as ShellCommand[])[0]!.state, 'cancelled');
    await f.registry.command({ action: 'archive', ...scope });
  } finally { await f.close(); }
});
