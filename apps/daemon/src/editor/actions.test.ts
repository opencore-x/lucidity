import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WorkspaceFiles, git } from './files.js';
import { FileActions } from './fileActions.js';
import { GitActions } from './gitActions.js';
async function fixture(t: { after: (fn: () => Promise<unknown>) => void }) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), 'lucidity-code-actions-'),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  await fs.mkdir(repo);
  await git(repo, ['init', '-b', 'main']);
  await git(repo, ['config', 'user.name', 'Test']);
  await git(repo, ['config', 'user.email', 'test@example.invalid']);
  await fs.writeFile(path.join(repo, 'one.ts'), 'export const ONE = 1;\n');
  await fs.writeFile(path.join(repo, 'two.ts'), 'export const TWO = 2;\n');
  await fs.writeFile(path.join(repo, '.gitignore'), 'ignored/\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Initial']);
  const workspace = { id: 'registered', path: repo, branch: 'main', status: 'idle' as 'idle' | 'running' | 'needs-approval' };
  const store = new WorkspaceFiles(path.join(root, 'state'), (id) => {
    if (id !== workspace.id) throw new Error('Unregistered workspace');
    return workspace;
  });
  return {
    root,
    repo,
    store,
    workspace,
    files: new FileActions(store),
    delivery: new GitActions(store),
  };
}
test('create and rename never replace an existing file and reject external parents', async (t) => {
  const { root, repo, workspace, files } = await fixture(t);
  await files.create(workspace.id, 'src/new.ts');
  await assert.rejects(files.create(workspace.id, 'one.ts'));
  await assert.rejects(files.rename(workspace.id, 'one.ts', 'two.ts'));
  assert.match(await fs.readFile(path.join(repo, 'one.ts'), 'utf8'), /ONE/);
  await fs.mkdir(path.join(root, 'outside'));
  await fs.symlink(path.join(root, 'outside'), path.join(repo, 'escape'));
  await assert.rejects(
    files.create(workspace.id, 'escape/private.ts'),
    /outside/,
  );
  await assert.rejects(fs.access(path.join(root, 'outside/private.ts')));
  await files.rename(workspace.id, 'one.ts', 'src/renamed.ts');
  assert.match(
    await fs.readFile(path.join(repo, 'src/renamed.ts'), 'utf8'),
    /ONE/,
  );
});
test('empty folders survive indexing and cannot replace files or escape the checkout', async t => {
  const { root, repo, workspace, files, store } = await fixture(t);
  await files.createFolder(workspace.id, 'empty/nested');
  await files.createFolder(workspace.id, 'ignored/private');
  const index = await store.files(workspace.id);
  assert.deepEqual(index.directories, ['empty', 'empty/nested']);
  assert.equal(index.paths.some(path => path.startsWith('empty')), false);
  await assert.rejects(files.createFolder(workspace.id, 'one.ts'));
  await assert.rejects(files.createFolder(workspace.id, 'empty'));
  await fs.mkdir(path.join(root, 'outside'));
  await fs.symlink(path.join(root, 'outside'), path.join(repo, 'escape'));
  for (const folder of ['escape/new', '../outside/new', '.git/new'])
    await assert.rejects(files.createFolder(workspace.id, folder));
  await assert.rejects(fs.access(path.join(root, 'outside/new')));
});
test('deletion requires the current version and undo cannot overwrite a replacement', async (t) => {
  const { repo, store, workspace, files } = await fixture(t);
  const file = await store.read(workspace.id, 'one.ts');
  await assert.rejects(
    files.remove(workspace.id, 'one.ts', 'stale'),
    /changed/,
  );
  const deleted = await files.remove(workspace.id, 'one.ts', file.version);
  await assert.rejects(fs.access(path.join(repo, 'one.ts')));
  await fs.writeFile(path.join(repo, 'one.ts'), 'replacement');
  await assert.rejects(files.restore(workspace.id, deleted.recoveryId));
  assert.equal(
    await fs.readFile(path.join(repo, 'one.ts'), 'utf8'),
    'replacement',
  );
  await fs.rm(path.join(repo, 'one.ts'));
  await files.restore(workspace.id, deleted.recoveryId);
  assert.equal(await fs.readFile(path.join(repo, 'one.ts'), 'utf8'), file.text);
});
test('project search includes untracked text, ignores ignored files and does not follow outside symlinks', async (t) => {
  const { root, repo, workspace, files } = await fixture(t);
  await fs.mkdir(path.join(repo, 'ignored'));
  await fs.writeFile(path.join(repo, 'ignored/private'), 'needle');
  await fs.writeFile(path.join(root, 'private'), 'needle outside');
  await fs.symlink(path.join(root, 'private'), path.join(repo, 'outside'));
  await fs.writeFile(path.join(repo, 'untracked.ts'), '// Needle\n');
  const result = await files.search(workspace.id, 'needle');
  assert.deepEqual(
    result.matches.map((m) => [m.path, m.line, m.column]),
    [['untracked.ts', 1, 4]],
  );
});
test('commit includes selected files only, retaining unrelated pre-staged changes', async (t) => {
  const { repo, workspace, delivery } = await fixture(t);
  await fs.writeFile(path.join(repo, 'one.ts'), 'selected');
  await fs.writeFile(path.join(repo, 'two.ts'), 'unselected');
  await git(repo, ['add', 'two.ts']);
  await delivery.commit(workspace.id, 'Selected change', ['one.ts']);
  assert.equal(await git(repo, ['show', 'HEAD:one.ts']), 'selected');
  assert.match(await git(repo, ['show', 'HEAD:two.ts']), /TWO/);
  assert.match(await git(repo, ['diff', '--cached', '--name-only']), /two.ts/);
});

test('a selected filename containing a wildcard cannot commit other files', async (t) => {
  const { repo, workspace, delivery } = await fixture(t);
  await fs.writeFile(path.join(repo, '*.ts'), 'literal filename');
  await fs.writeFile(path.join(repo, 'one.ts'), 'unselected modification');
  await delivery.commit(workspace.id, 'Only the literal filename', ['*.ts']);
  assert.equal(await git(repo, ['show', 'HEAD:*.ts']), 'literal filename');
  assert.match(await git(repo, ['show', 'HEAD:one.ts']), /ONE/);
});
test('committing a rename includes the old path and diff uses its original contents', async (t) => {
  const { repo, store, workspace, delivery } = await fixture(t);
  await git(repo, ['mv', 'one.ts', 'renamed.ts']);
  const diff = await store.diff(workspace.id, 'renamed.ts');
  assert.equal(diff.before, diff.after);
  await delivery.commit(workspace.id, 'Rename one', ['renamed.ts']);
  await assert.rejects(git(repo, ['show', 'HEAD:one.ts']));
  assert.match(await git(repo, ['show', 'HEAD:renamed.ts']), /ONE/);
  assert.equal((await store.changes(workspace.id)).files.length, 0);
});
test('Git delivery refuses to race an active agent and clears its lock after failure', async (t) => {
  const { store, workspace, delivery } = await fixture(t);
  workspace.status = 'running';
  await assert.rejects(delivery.push(workspace.id), /agent/);
  workspace.status = 'idle';
  await assert.rejects(delivery.push(workspace.id));
  assert.equal(store.mutations.has(workspace.id), false);
  assert.equal(store.get(workspace.id).status, 'idle');
});
