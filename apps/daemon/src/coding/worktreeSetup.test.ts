import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { RuntimeStore } from '../runtimeStore.js';
import { WorkspaceRegistry } from './workspaceRegistry.js';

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

test('a new worktree gets the repository\'s listed files and runs its setup command', async () => {
  const f = fixture();
  try {
    const saved = await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: {
      copy: ['.env', '.env.prod*'], setup: 'printf %s $LUCIDITY_ROOT_PATH > root && test -f .env && touch ready' } });
    assert.deepEqual(saved.settings?.copy, ['.env', '.env.prod*']);
    assert.equal((await f.registry.command({ action: 'settings', repoId: 'repo' })).settings?.setup, saved.settings?.setup);
    writeFileSync(join(f.repo, '.env'), 'SECRET=1');
    writeFileSync(join(f.repo, '.env.production'), 'SECRET=2');
    writeFileSync(join(f.repo, '.env.local'), 'MINE=1');
    const id = uuidv7();
    assert.equal((await f.registry.create('repo', id)).setup, 'running');
    const { path } = await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: id, prompt: 'work' });
    assert.equal(readFileSync(join(path, '.env'), 'utf8'), 'SECRET=1');
    assert.equal(readFileSync(join(path, '.env.production'), 'utf8'), 'SECRET=2');
    assert.equal(existsSync(join(path, '.env.local')), false);
    assert.equal(existsSync(join(path, 'ready')), true);
    assert.equal(readFileSync(join(path, 'root'), 'utf8'), f.repo);
    assert.equal(f.registry.list()[0]?.setup, undefined);
    assert.equal(f.registry.list()[0]?.error, undefined);
  } finally { f.close(); }
});

test('a failing setup command is noted on the worktree and can be run again', async () => {
  const f = fixture();
  try {
    await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: [], setup: 'echo no deps >&2; exit 3' } });
    const id = uuidv7();
    await f.registry.create('repo', id);
    const { path } = await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: id, prompt: 'work' });
    let worker = f.registry.list()[0];
    assert.equal(worker?.state, 'ready');
    assert.equal(worker?.setup, 'failed');
    assert.match(worker?.error ?? '', /no deps/);
    await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: [], setup: 'touch fixed' } });
    assert.equal((await f.registry.command({ action: 'setup', repoId: 'repo', workerId: id })).workers[0]?.setup, 'running');
    await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: id, prompt: 'work' });
    worker = f.registry.list()[0];
    assert.equal(worker?.setup, undefined);
    assert.equal(worker?.error, undefined);
    assert.equal(existsSync(join(path, 'fixed')), true);
  } finally { f.close(); }
});

test('a repository with no settings runs nothing, whatever files it carries', async () => {
  const f = fixture();
  try {
    mkdirSync(join(f.repo, '.other-tool'));
    writeFileSync(join(f.repo, '.other-tool', 'settings.toml'), '[scripts]\nsetup = "touch ran"\n');
    mkdirSync(join(f.repo, '.lucidity'));
    writeFileSync(join(f.repo, '.lucidity', 'worktree.json'), JSON.stringify({ setup: 'touch ran' }));
    const id = uuidv7();
    assert.equal((await f.registry.create('repo', id)).setup, undefined);
    const { path } = await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: id, prompt: 'work' });
    assert.equal(existsSync(join(path, 'ran')), false);
  } finally { f.close(); }
});

test('settings report where the repository lives and what the copy list matches', async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.repo, '.env'), 'SECRET=1');
    const saved = await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: ['.env', 'missing.txt'] } });
    assert.deepEqual(saved.places?.copyMatches, ['.env']);
    assert.equal(saved.places?.worktrees, join(f.base, 'wt', 'repo'));
    assert.equal(typeof saved.places?.root, 'string');
  } finally { f.close(); }
});

test('the archive command runs first, a failure keeps the worktree, and a deleted branch comes back on restore', async () => {
  const f = fixture();
  try {
    await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: [], archiveScript: 'exit 4', deleteBranchOnArchive: true } });
    const id = uuidv7();
    const worker = await f.registry.create('repo', id);
    const path = join(f.base, 'wt', 'repo', id);
    writeFileSync(join(path, 'work'), 'done');
    git(path, 'add', 'work'); git(path, '-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'work');
    writeFileSync(join(path, 'draft'), 'unfinished');
    await assert.rejects(f.registry.command({ action: 'archive', repoId: 'repo', workerId: id }), /archive command failed/);
    assert.equal(existsSync(path), true);
    await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: [],
      archiveScript: `printf %s "$LUCIDITY_WORKTREE_NAME" > ${JSON.stringify(join(f.root, 'archived'))}`, deleteBranchOnArchive: true } });
    await f.registry.command({ action: 'archive', repoId: 'repo', workerId: id });
    assert.equal(readFileSync(join(f.root, 'archived'), 'utf8'), worker.title);
    assert.equal(existsSync(path), false);
    assert.equal(git(f.repo, 'branch', '--list', worker.branch!), '');
    await f.registry.command({ action: 'restore', repoId: 'repo', workerId: id });
    assert.equal(git(path, 'log', '-1', '--format=%s'), 'work');
    assert.equal(readFileSync(join(path, 'draft'), 'utf8'), 'unfinished');
    assert.equal(git(path, 'branch', '--show-current'), worker.branch);
  } finally { f.close(); }
});

test('a worktree is archived once its pull request merged, unless it has moved on or the repository did not ask', async () => {
  const f = fixture();
  try {
    const id = uuidv7();
    const worker = await f.registry.create('repo', id);
    const path = join(f.base, 'wt', 'repo', id);
    const tip = git(path, 'rev-parse', 'HEAD');
    const merged = async (_root: string, branch: string) => (branch === worker.branch ? tip : undefined);
    assert.deepEqual(await f.registry.archiveMerged(merged), []);
    await f.registry.command({ action: 'save-settings', repoId: 'repo', settings: { copy: [], archiveOnMerge: true } });
    assert.deepEqual(await f.registry.archiveMerged(async () => 'someotherhead'), []);
    assert.deepEqual(await f.registry.archiveMerged(async () => undefined), []);
    assert.deepEqual(await f.registry.archiveMerged(merged), [id]);
    assert.equal(f.registry.list()[0]?.state, 'archived');
    assert.equal(existsSync(path), false);
  } finally { f.close(); }
});

test('stopping setup kills its shell and child commands before returning', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lucid-setup-stop-'));
  try {
    const { runSetupScript } = await import('./worktreeSetup.js');
    const controller = new AbortController();
    const run = runSetupScript(root, root, 'test', 'sleep 30 & echo $! > child-pid; wait', undefined, controller.signal);
    const rejected = assert.rejects(run, /stopped/);
    for (let attempt = 0; attempt < 100 && !existsSync(join(root, 'child-pid')); attempt++) await new Promise((resolve) => setTimeout(resolve, 10));
    const pid = Number(readFileSync(join(root, 'child-pid'), 'utf8').trim());
    controller.abort(); await rejected;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { process.kill(pid, 0); } catch (error) {
        assert.equal((error as NodeJS.ErrnoException).code, 'ESRCH'); return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail('Setup child process survived cancellation');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
