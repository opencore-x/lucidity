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
    mkdirSync(join(f.repo, '.conductor'));
    writeFileSync(join(f.repo, '.conductor', 'settings.toml'), '[scripts]\nsetup = "touch ran"\n');
    mkdirSync(join(f.repo, '.lucidity'));
    writeFileSync(join(f.repo, '.lucidity', 'worktree.json'), JSON.stringify({ setup: 'touch ran' }));
    const id = uuidv7();
    assert.equal((await f.registry.create('repo', id)).setup, undefined);
    const { path } = await f.registry.prepare({ id: uuidv7(), repoId: 'repo', workerId: id, prompt: 'work' });
    assert.equal(existsSync(join(path, 'ran')), false);
  } finally { f.close(); }
});
