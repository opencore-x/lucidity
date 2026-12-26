import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { TurnLogStore } from '../turnLog.js';
import { WorkspaceRegistry } from '../coding/workspaceRegistry.js';

test('same-Mac reads cover current worktrees, and Main only where in-place work is allowed', async t => {
  const root = await mkdtemp(join(tmpdir(), 'lucidity-offline-list.'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = { id: 'fixture', path: join(root, 'repo') };
  await mkdir(join(repo.path, '.git'), { recursive: true });
  const logs = new TurnLogStore({ dir: join(root, 'turns') });
  t.after(() => logs.close());
  const registry = new WorkspaceRegistry(logs.runtime, () => [repo], join(root, 'worktrees'));
  const worker = (suffix: string, state: string, repoId = repo.id) => {
    const workerId = '01900000-0000-7000-8000-0000000000' + suffix;
    logs.runtime.set('workers', workerId, { workerId, repoId, title: 'Worktree ' + suffix, state, conversationId: workerId });
    return workerId;
  };
  const ready = worker('a1', 'ready'), failed = worker('a2', 'setup_failed'), archived = worker('a3', 'archived');
  const removedRepo = worker('a4', 'ready', 'gone');

  const listed = registry.offlineConversations(true);
  assert.deepEqual(listed.map(entry => entry.workerId), [undefined, ready, failed]);
  assert.equal(listed[0]!.label, 'Main');
  assert.equal(listed[0]!.revision, '0');
  assert.deepEqual(registry.offlineConversations(false).map(entry => entry.workerId), [ready, failed]);
  assert.equal(registry.offlineConversation({ repoId: repo.id }, false), undefined);
  for (const target of [{ repoId: repo.id, workerId: archived }, { repoId: 'gone', workerId: removedRepo },
    { repoId: repo.id, workerId: removedRepo }, { repoId: repo.id, workerId: 'unknown' }, { repoId: 'gone' }])
    assert.equal(registry.offlineConversation(target, true), undefined);
  logs.runtime.delete('workers', ready);
  assert.equal(registry.offlineConversation({ repoId: repo.id, workerId: ready }, true), undefined);
});
