import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceFiles, git, MAX_FILE_BYTES } from './files.js';
async function fixture(t: { after: (fn: () => Promise<unknown>) => void }) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), 'lucidity-code-test-'),
  );
  t.after(() => fs.rm(directory, { force: true, recursive: true }));
  const repo = path.join(directory, 'repo');
  await fs.mkdir(repo);
  await git(repo, ['init', '-b', 'main']);
  await git(repo, ['config', 'user.email', 'test@example.invalid']);
  await git(repo, ['config', 'user.name', 'Test']);
  await fs.writeFile(
    path.join(repo, 'hello.ts'),
    'export const hello = "world";\n',
  );
  await fs.writeFile(path.join(repo, '.gitignore'), 'ignored/\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Initial']);
  const workspace = { id: 'registered', path: repo, branch: 'main', status: 'idle' as 'idle' | 'running' | 'needs-approval' };
  const store = new WorkspaceFiles(path.join(directory, 'state'), (id) => {
    if (id !== workspace.id) throw new Error('Unregistered workspace');
    return workspace;
  });
  return { directory, repo, store, workspace };
}
test('image previews preserve bytes and reject disguised, oversized and out-of-scope files', async t => {
  const { store, repo, directory, workspace } = await fixture(t);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=', 'base64');
  await fs.writeFile(path.join(repo, 'image.png'), png);
  const image = await store.imagePreview(workspace.id, 'image.png');
  assert.equal(image.dataUrl, `data:image/png;base64,${png.toString('base64')}`);
  await assert.rejects(store.read(workspace.id, 'image.png'), /Binary/);
  await fs.writeFile(path.join(repo, 'disguised.png'), '<svg onload="alert(1)"/>');
  await assert.rejects(store.imagePreview(workspace.id, 'disguised.png'), /not a supported/);
  await fs.writeFile(path.join(repo, 'large.png'), Buffer.alloc(MAX_FILE_BYTES + 1));
  await assert.rejects(store.imagePreview(workspace.id, 'large.png'), /preview limit/);
  await fs.writeFile(path.join(directory, 'outside.png'), png);
  await fs.symlink(path.join(directory, 'outside.png'), path.join(repo, 'linked.png'));
  for (const file of ['../outside.png', 'linked.png', '.git/config'])
    await assert.rejects(store.imagePreview(workspace.id, file));
});

test('stale human saves preserve the agent edit and return both versions', async (t) => {
  const { store, repo, workspace } = await fixture(t);
  const opened = await store.read(workspace.id, 'hello.ts');
  await fs.writeFile(path.join(repo, 'hello.ts'), 'agent edit\n');
  const saved = await store.save(
    workspace.id,
    'hello.ts',
    'human edit\n',
    opened.version,
  );
  assert.equal(saved.ok, false);
  if (!saved.ok) assert.equal(saved.disk?.text, 'agent edit\n');
  assert.equal(
    await fs.readFile(path.join(repo, 'hello.ts'), 'utf8'),
    'agent edit\n',
  );
});
test('concurrent saves with the same version cannot both overwrite the file', async (t) => {
  const { store, workspace } = await fixture(t);
  const opened = await store.read(workspace.id, 'hello.ts');
  const results = await Promise.all([
    store.save(workspace.id, 'hello.ts', 'first', opened.version),
    store.save(workspace.id, 'hello.ts', 'second', opened.version),
  ]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  // Realpath resolution can finish in either order. Exactly one writer wins;
  // the loser must report that writer's complete content as its conflict.
  const winner = results.find((result) => result.ok)!;
  const loser = results.find((result) => !result.ok)!;
  assert.ok(winner.ok && !loser.ok);
  assert.equal((await store.read(workspace.id, 'hello.ts')).text, winner.file.text);
  assert.equal(loser.disk?.text, winner.file.text);
});
test('workspace file access rejects traversal, outside symlinks, and Git metadata aliases', async (t) => {
  const { store, directory, repo, workspace } = await fixture(t);
  await fs.writeFile(path.join(directory, 'private.txt'), 'private');
  await fs.symlink(
    path.join(directory, 'private.txt'),
    path.join(repo, 'outside'),
  );
  await fs.symlink(
    path.join(repo, '.git', 'config'),
    path.join(repo, 'git-config-alias'),
  );
  for (const filename of [
    '../private.txt',
    '/etc/passwd',
    '.git/config',
    '.GIT/config',
    'hello.ts:secret',
    './hello.ts',
    'outside',
    'git-config-alias',
  ])
    await assert.rejects(store.read(workspace.id, filename));
});
test('internal symlink edits preserve the link and executable file mode', async (t) => {
  const { store, repo, workspace } = await fixture(t);
  await fs.chmod(path.join(repo, 'hello.ts'), 0o755);
  await fs.symlink('hello.ts', path.join(repo, 'alias.ts'));
  const file = await store.read(workspace.id, 'alias.ts');
  assert.equal(
    (await store.save(workspace.id, 'alias.ts', 'changed', file.version)).ok,
    true,
  );
  assert.equal(
    (await fs.lstat(path.join(repo, 'alias.ts'))).isSymbolicLink(),
    true,
  );
  assert.equal(
    (await fs.stat(path.join(repo, 'hello.ts'))).mode & 0o777,
    0o755,
  );
});
test('diff includes unstaged, staged, renamed and untracked contents', async (t) => {
  const { store, repo, workspace } = await fixture(t);
  await git(repo, ['mv', 'hello.ts', 'renamed.ts']);
  await fs.writeFile(path.join(repo, 'new file.ts'), 'new content');
  const changes = await store.changes(workspace.id);
  assert.deepEqual(changes.files.map((f) => f.path).sort(), [
    'new file.ts',
    'renamed.ts',
  ]);
  assert.equal(
    (await store.diff(workspace.id, 'new file.ts')).after,
    'new content',
  );
  assert.equal(
    (await store.diff(workspace.id, 'renamed.ts')).after,
    'export const hello = "world";\n',
  );
});
test('deleted files reject save and can still be reviewed', async (t) => {
  const { store, repo, workspace } = await fixture(t);
  const file = await store.read(workspace.id, 'hello.ts');
  await fs.rm(path.join(repo, 'hello.ts'));
  assert.deepEqual(
    await store.save(workspace.id, 'hello.ts', 'draft', file.version),
    { ok: false, disk: null },
  );
  assert.equal((await store.diff(workspace.id, 'hello.ts')).before, file.text);
});
test('binary and oversized files are refused without decoding or replacing them', async (t) => {
  const { store, repo, workspace } = await fixture(t);
  await fs.writeFile(path.join(repo, 'binary'), Buffer.from([0, 255, 2]));
  await fs.writeFile(
    path.join(repo, 'large'),
    Buffer.alloc(MAX_FILE_BYTES + 1, 65),
  );
  await assert.rejects(store.read(workspace.id, 'binary'), /Binary/);
  await assert.rejects(store.read(workspace.id, 'large'), /2 MB/);
});

test('tracking counts distinguish local, synced, diverged, missing upstream and detached branches', async t => {
  const { directory, repo, store, workspace } = await fixture(t);
  let status = await store.changes(workspace.id);
  assert.equal(status.upstream, null);
  assert.equal(status.ahead, undefined);
  const initial = status.head;
  await git(repo, ['config', 'remote.origin.url', path.join(directory, 'remote.git')]);
  await git(repo, ['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']);
  await git(repo, ['update-ref', 'refs/remotes/origin/main', initial]);
  await git(repo, ['branch', '--set-upstream-to=origin/main', 'main']);
  status = await store.changes(workspace.id);
  assert.equal(status.upstream, 'origin/main');
  assert.deepEqual([status.ahead, status.behind], [0, 0]);
  await git(repo, ['commit', '--allow-empty', '-m', 'Local change']);
  status = await store.changes(workspace.id);
  assert.deepEqual([status.ahead, status.behind], [1, 0]);
  const remote = (await git(repo, ['commit-tree', `${initial}^{tree}`, '-p', initial, '-m', 'Remote change'])).trim();
  await git(repo, ['update-ref', 'refs/remotes/origin/main', remote]);
  status = await store.changes(workspace.id);
  assert.deepEqual([status.ahead, status.behind], [1, 1]);
  await git(repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
  status = await store.changes(workspace.id);
  assert.equal(status.upstream, 'origin/main');
  assert.equal(status.ahead, undefined);
  assert.equal(status.behind, undefined);
  await git(repo, ['checkout', '--detach', 'HEAD']);
  status = await store.changes(workspace.id);
  assert.equal(status.branch, 'detached');
  assert.equal(status.upstream, null);
});
