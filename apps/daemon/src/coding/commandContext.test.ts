import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { commandContext } from './commandContext.js';
import { sessionWorktreePath } from './worktree.js';

test('command discovery resolves only existing allowlisted workspaces without creating them', () => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-command-context-'));
  try {
    const repo = join(root, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    const config = {
      repos: [{ id: 'project', path: repo }],
      repoRoots: [],
      allowInPlace: true,
    };
    assert.deepEqual(commandContext(undefined, config), {});
    assert.deepEqual(
      commandContext({ repoId: 'project', mode: 'in-place' }, config),
      {
        cwd: repo,
        permissionMode: 'auto',
      },
    );
    assert.throws(
      () => commandContext({ repoId: '/tmp' }, config),
      /not available/,
    );
    assert.throws(
      () =>
        commandContext(
          { repoId: 'project', mode: 'in-place' },
          { ...config, allowInPlace: false },
        ),
      /does not allow/,
    );
    const base = join(root, 'worktrees');
    assert.throws(
      () => commandContext({ repoId: 'project' }, config, base),
      /Start a conversation/,
    );
    assert.equal(existsSync(base), false);
    const cwd = sessionWorktreePath('project', base, 'worker');
    mkdirSync(cwd, { recursive: true });
    assert.deepEqual(
      commandContext({ repoId: 'project', workerId: 'worker' }, config, base),
      { cwd, permissionMode: 'auto' },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('command discovery finds live projects under trusted roots for checkout and worker conversations', () => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-command-roots-'));
  try {
    const trusted = join(root, 'projects');
    const repo = join(trusted, 'org', 'project');
    const repoId = `${basename(trusted)}/org/project`;
    const config = { repos: [], repoRoots: [trusted], allowInPlace: true };
    const context = { repoId, mode: 'in-place' as const };
    assert.throws(() => commandContext(context, config), /not available/);

    // Like the project picker, a new checkout is available without a restart
    // or an explicit repos entry.
    mkdirSync(join(repo, '.git'), { recursive: true });
    assert.deepEqual(commandContext(context, config), {
      cwd: repo,
      permissionMode: 'auto',
    });
    assert.throws(
      () => commandContext(context, { ...config, allowInPlace: false }),
      /does not allow/,
    );

    const base = join(root, 'worktrees');
    const worker = { repoId, workerId: 'worker', mode: 'worktree' as const };
    assert.throws(
      () => commandContext(worker, config, base),
      /Start a conversation/,
    );
    assert.equal(existsSync(base), false);
    const cwd = sessionWorktreePath(repoId, base, worker.workerId);
    mkdirSync(cwd, { recursive: true });
    assert.deepEqual(commandContext(worker, config, base), {
      cwd,
      permissionMode: 'auto',
    });
    assert.throws(
      () => commandContext({ repoId: repo, mode: 'in-place' }, config),
      /not available/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
