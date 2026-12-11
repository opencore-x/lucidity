import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { DaemonConfig } from '../config.js';
import { addRepositories } from './addRepositories.js';
import { cloneRepo, cloneRepository } from './cloneRepo.js';
import { LUCIDITY_FOLDER_README, prepareLucidityFolder, prepareLucidityFolders, runRepoFoldersCli } from './lucidityFolder.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

function scratch(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lucidity-folder-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = (name = 'app') => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 'a@b.c'); git(dir, 'config', 'user.name', 'test');
    writeFileSync(join(dir, 'CLAUDE.md'), 'Existing instructions.\n');
    writeFileSync(join(dir, 'AGENTS.md'), 'Existing agents.\n');
    git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'init');
    return dir;
  };
  return { root, repo };
}

const excludeLines = (repo: string) => readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8').split('\n').filter(line => line === '/.lucidity/');

test('a new repository gets a README folder that git ignores, and nothing tracked changes', async t => {
  const { repo } = scratch(t);
  const dir = repo();
  assert.deepEqual(await prepareLucidityFolder(dir, {}), { created: true });
  assert.equal(readFileSync(join(dir, '.lucidity', 'README.md'), 'utf8'), LUCIDITY_FOLDER_README);
  assert.equal(excludeLines(dir).length, 1);
  assert.equal(git(dir, 'status', '--porcelain'), '', 'the folder stays out of git status');
  assert.equal(git(dir, 'ls-files'), 'AGENTS.md\nCLAUDE.md\n');
  assert.equal(readFileSync(join(dir, 'CLAUDE.md'), 'utf8'), 'Existing instructions.\n');
  assert.equal(readFileSync(join(dir, 'AGENTS.md'), 'utf8'), 'Existing agents.\n');
  assert.doesNotMatch(LUCIDITY_FOLDER_README, /\u2014/);
  assert.match(LUCIDITY_FOLDER_README, /https:\/\/lucidity\.build\//);
});

test('running it again changes nothing, even after the README was edited or the folder removed from the exclude', async t => {
  const { repo } = scratch(t);
  const dir = repo();
  await prepareLucidityFolder(dir, {});
  writeFileSync(join(dir, '.lucidity', 'README.md'), 'Edited by the team.\n');
  writeFileSync(join(dir, '.lucidity', 'orchestration.md'), 'Ours.\n');
  assert.deepEqual(await prepareLucidityFolder(dir, {}), { created: false, reason: 'exists' });
  assert.equal(readFileSync(join(dir, '.lucidity', 'README.md'), 'utf8'), 'Edited by the team.\n');
  assert.equal(excludeLines(dir).length, 1, 'one exclude entry, not two');
});

test('an existing .lucidity folder, tracked or not, is left alone and gains no exclude entry', async t => {
  const { repo } = scratch(t);
  const tracked = repo('tracked');
  mkdirSync(join(tracked, '.lucidity'));
  writeFileSync(join(tracked, '.lucidity', 'orchestration.md'), 'Shared rules.\n');
  git(tracked, 'add', '-A'); git(tracked, 'commit', '-qm', 'share');
  assert.deepEqual(await prepareLucidityFolder(tracked, {}), { created: false, reason: 'exists' });
  assert.deepEqual(readFileSync(join(tracked, '.lucidity', 'orchestration.md'), 'utf8'), 'Shared rules.\n');
  assert.equal(existsSync(join(tracked, '.lucidity', 'README.md')), false);
  assert.equal(excludeLines(tracked).length, 0, 'an exclude entry would hide new files in a shared folder');

  const untracked = repo('untracked');
  mkdirSync(join(untracked, '.lucidity'));
  assert.deepEqual(await prepareLucidityFolder(untracked, {}), { created: false, reason: 'exists' });
  assert.equal(excludeLines(untracked).length, 0);

  // Tracked in git but missing from the working tree: still the repository's folder, not ours to create.
  const removed = repo('removed');
  mkdirSync(join(removed, '.lucidity'));
  writeFileSync(join(removed, '.lucidity', 'a.md'), 'x\n');
  git(removed, 'add', '-A'); git(removed, 'commit', '-qm', 'share');
  rmSync(join(removed, '.lucidity'), { recursive: true });
  assert.deepEqual(await prepareLucidityFolder(removed, {}), { created: false, reason: 'tracked' });
  assert.equal(existsSync(join(removed, '.lucidity')), false);
  assert.equal(excludeLines(removed).length, 0);
});

test('worktrees of the repository read the same exclude', async t => {
  const { repo, root } = scratch(t);
  const dir = repo();
  await prepareLucidityFolder(dir, {});
  const worktree = join(root, 'worktree');
  git(dir, 'worktree', 'add', '-q', '-b', 'topic', worktree);
  mkdirSync(join(worktree, '.lucidity'));
  writeFileSync(join(worktree, '.lucidity', 'notes.md'), 'scratch\n');
  assert.equal(git(worktree, 'status', '--porcelain'), '', 'git ignores the folder in the worktree too');
  assert.match(git(worktree, 'check-ignore', '-v', '.lucidity/notes.md'), /info\/exclude/);
  // Adding a repository from inside a worktree resolves to the one shared exclude file.
  const other = join(root, 'worktree-2');
  git(dir, 'worktree', 'add', '-q', '-b', 'topic-2', other);
  assert.deepEqual(await prepareLucidityFolder(other, {}), { created: true });
  assert.equal(excludeLines(dir).length, 1, 'still a single entry in the common git dir');
});

test('a trailing-newline-less or already-listed exclude file is handled', async t => {
  const { repo } = scratch(t);
  const bare = repo('bare');
  writeFileSync(join(bare, '.git', 'info', 'exclude'), '*.log');
  await prepareLucidityFolder(bare, {});
  assert.equal(readFileSync(join(bare, '.git', 'info', 'exclude'), 'utf8'), '*.log\n/.lucidity/\n');

  const listed = repo('listed');
  writeFileSync(join(listed, '.git', 'info', 'exclude'), '.lucidity/\n');
  assert.deepEqual(await prepareLucidityFolder(listed, {}), { created: true });
  assert.equal(readFileSync(join(listed, '.git', 'info', 'exclude'), 'utf8'), '.lucidity/\n', 'an equivalent entry is not repeated');
});

test('the flag turns every path off, and a folder that is not a checkout is skipped quietly', async t => {
  const { repo, root } = scratch(t);
  const dir = repo();
  assert.deepEqual(await prepareLucidityFolder(dir, { lucidityFolder: false }), { created: false, reason: 'disabled' });
  assert.equal(existsSync(join(dir, '.lucidity')), false);
  assert.equal(excludeLines(dir).length, 0);
  const plain = join(root, 'plain'); mkdirSync(plain);
  assert.deepEqual(await prepareLucidityFolder(plain, {}), { created: false, reason: 'not-a-checkout' });
  assert.equal(existsSync(join(plain, '.lucidity')), false);
  assert.deepEqual(await prepareLucidityFolder(join(root, 'missing'), {}), { created: false, reason: 'not-a-checkout' });
});

test('adding a repository creates the folder once, and re-adding does not backfill or recreate it', async t => {
  const { repo, root } = scratch(t);
  const dir = repo();
  const file = join(root, 'config.json');
  const config = { apiKey: 'fixture', apiUrl: 'https://fixture.invalid', repos: [], repoRoots: [] } as unknown as DaemonConfig;
  writeFileSync(file, JSON.stringify(config));
  const [added] = await addRepositories(config, file, { paths: [dir] });
  assert.ok(added);
  assert.equal(readFileSync(join(dir, '.lucidity', 'README.md'), 'utf8'), LUCIDITY_FOLDER_README);
  rmSync(join(dir, '.lucidity'), { recursive: true });
  await addRepositories(config, file, { paths: [dir] });
  assert.equal(existsSync(join(dir, '.lucidity')), false, 'a repository Lucidity already knew is not touched again');

  const off = repo('off');
  config.lucidityFolder = false;
  await addRepositories(config, file, { paths: [off] });
  assert.equal(existsSync(join(off, '.lucidity')), false);
  assert.equal(excludeLines(off).length, 0);
});

test('the one-shot gives every known repository its folder and reports each', async t => {
  const { repo, root } = scratch(t);
  const [a, b, shared] = [repo('a'), repo('b'), repo('c')];
  mkdirSync(join(shared, '.lucidity'));
  const config = { repos: [{ id: 'x/a', path: a }, { id: 'x/b', path: b }, { id: 'x/c', path: shared }], repoRoots: [] };
  const results = await prepareLucidityFolders(config);
  assert.deepEqual(results.map(entry => [entry.id, entry.result]), [['x/a', { created: true }], ['x/b', { created: true }],
    ['x/c', { created: false, reason: 'exists' }]]);
  const lines: string[] = [];
  assert.equal(await runRepoFoldersCli(config, line => lines.push(line)), 0);
  assert.match(lines.join('\n'), /skipped {2}x\/a .*already has a \.lucidity folder/);
  assert.match(lines.at(-1)!, /Created 0 of 3/);
  const off: string[] = [];
  await runRepoFoldersCli({ ...config, lucidityFolder: false }, line => off.push(line));
  assert.match(off.join('\n'), /"lucidityFolder" is false/);
  assert.ok(root);
});

test('a clone, from the phone or the desktop, gets the folder unless the flag is off', async t => {
  const { root } = scratch(t);
  // A git that "clones" by initialising the destination, so no network is needed.
  const bin = join(root, 'bin'); mkdirSync(bin);
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nif [ "$1" = clone ]; then for last; do :; done; exec "${real}" init -q -b main "$last"; fi\nexec "${real}" "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const path = process.env['PATH'];
  process.env['PATH'] = `${bin}${delimiter}${path}`;
  t.after(() => { process.env['PATH'] = path; });

  const workspace = join(root, 'workspace'); mkdirSync(workspace);
  const out: any[] = [];
  await cloneRepo({ id: '00000000-0000-7000-8000-000000000000', url: 'https://github.com/o/phone.git' },
    { workspaceRoot: workspace, roots: [workspace], send: message => out.push(message) });
  assert.equal(out.at(-1)?.type, 'done', JSON.stringify(out.at(-1)));
  assert.equal(readFileSync(join(workspace, 'phone', '.lucidity', 'README.md'), 'utf8'), LUCIDITY_FOLDER_README);
  assert.equal(excludeLines(join(workspace, 'phone')).length, 1);

  const desktop = await cloneRepository({ source: 'https://github.com/o/desktop.git', root: workspace }, { roots: [workspace] });
  assert.equal(desktop.cloned, true);
  assert.equal(existsSync(join(workspace, 'desktop', '.lucidity', 'README.md')), true);

  await cloneRepo({ id: '00000000-0000-7000-8000-000000000000', url: 'https://github.com/o/quiet.git' },
    { workspaceRoot: workspace, roots: [workspace], send: message => out.push(message), lucidityFolder: false });
  assert.equal(out.at(-1)?.type, 'done');
  assert.equal(existsSync(join(workspace, 'quiet', '.lucidity')), false);
  await cloneRepository({ source: 'https://github.com/o/quieter.git', root: workspace }, { roots: [workspace], lucidityFolder: false });
  assert.equal(existsSync(join(workspace, 'quieter', '.lucidity')), false);
});
