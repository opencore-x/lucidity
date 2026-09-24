import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandContext } from './commandContext.js';
import { sessionWorktreePath } from './worktree.js';

test('command discovery resolves only existing allowlisted workspaces without creating them', () => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-command-context-'));
  try {
    const repo = join(root, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    const config = {
      repos: [{ id: 'project', path: repo }],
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
