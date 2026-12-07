import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { uuidv7 } from 'uuidv7';
import { RuntimeStore } from '../runtimeStore.js';
import { WorkspaceRegistry } from './workspaceRegistry.js';
import { WORKTREE_PAGE, worktreeListAnswer, worktreeReceiptAnswer } from './worktreeToolAnswer.js';

const long = 'x'.repeat(8000);

function fixture(count: number) {
  const root = mkdtempSync(join(tmpdir(), 'worktree-answer-'));
  mkdirSync(join(root, '.git'));
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  const ids = Array.from({ length: count }, () => uuidv7());
  ids.forEach((workerId, index) => {
    const path = `/Users/someone/.lucidity/worktrees/wt/owner-repository/${workerId}`;
    store.set('workers', workerId, {
      workerId, repoId: 'repo', title: `Improve the thing number ${index}`, brief: long, resume: long,
      workspaceId: workerId, conversationId: JSON.stringify(['code', 'repo', workerId]),
      state: index % 3 === 0 ? 'ready' : 'archived', error: long, path,
      branch: `wt/owner-repository/${workerId}`, port: 4100 + index * 10,
      createdAt: new Date(index * 1000).toISOString(), updatedAt: new Date(index * 1000).toISOString(),
    });
    store.set('agent-worktree-creations', workerId, { action: 'create', repoId: 'repo', workerId, state: 'ready' });
    store.set('worktree-operations', `op-${index}`, {
      id: `op-${index}`, repoId: 'repo', workerId, title: 'Old', action: 'archive', state: index === 1 ? 'waiting' : 'done',
      message: long, updatedAt: new Date(index * 1000).toISOString(), force: true,
    });
  });
  const registry = new WorkspaceRegistry(store, () => [{ id: 'repo', path: root }]);
  const close = () => { store.close(); rmSync(root, { recursive: true, force: true }); };
  return { root, store, registry, ids, close };
}

test('a computer with hundreds of worktrees still answers briefly', t => {
  const { registry, ids, close } = fixture(300);
  t.after(close);
  const answer = worktreeListAnswer(registry.toolRecords());
  const text = JSON.stringify(answer);
  assert.ok(text.length < 50_000, `${text.length} characters`);
  assert.match(answer.nextWorkerId, /^[a-f0-9]{8}-[a-f0-9]{4}-7/);
  assert.deepEqual(answer.total, { active: 100, archived: 200 });
  assert.equal(answer.workers.length, WORKTREE_PAGE);
  assert.equal(answer.workers[0]!.workerId, ids[297]);
  assert.equal(answer.workers[0]!.path, `/Users/someone/.lucidity/worktrees/wt/owner-repository/${ids[297]}`);
  for (const key of ['brief', 'resume', 'overview', 'force']) assert.ok(!text.includes(`"${key}"`), key);
  assert.ok(answer.operations.some(op => op.id === 'op-1'), 'a waiting receipt is never paged away');
  assert.equal(answer.operations.length, 11);
  assert.equal(answer.creations.length, 10);
  // The app reads the unchanged snapshot.
  assert.equal(registry.snapshot().workers.length, 300);
  assert.equal(registry.snapshot().workers[0]!.brief, long);
});

test('paging reaches every worktree once, archived ones on request', t => {
  const { registry, close } = fixture(300);
  t.after(close);
  for (const [archived, total] of [[false, 100], [true, 200]] as const) {
    const seen = new Set<string>();
    let offset: number | undefined = 0;
    while (offset !== undefined) {
      const page: ReturnType<typeof worktreeListAnswer> = worktreeListAnswer(registry.toolRecords(), { archived, offset });
      for (const worktree of page.workers) {
        assert.equal(worktree.state === 'archived', archived);
        seen.add(worktree.workerId);
      }
      offset = page.nextOffset;
    }
    assert.equal(seen.size, total);
  }
});

test('one worktree and its receipts are found by ID or checkout path, however old', t => {
  const { root, store, registry, ids, close } = fixture(120);
  t.after(close);
  const archived = ids[2]!;
  const byId = worktreeListAnswer(registry.toolRecords(), { workerId: archived });
  assert.deepEqual(byId.workers.map(w => w.workerId), [archived]);
  assert.deepEqual(byId.operations.map(op => op.id), ['op-2']);
  assert.deepEqual(byId.creations.map(c => c.workerId), [archived]);

  const checkout = join(root, 'checkout'), link = join(root, 'link');
  mkdirSync(checkout);
  symlinkSync(checkout, link);
  const ready = ids[3]!;
  store.set('workers', ready, { ...store.get<object>('workers', ready), path: checkout });
  for (const path of [checkout, `${checkout}/`, link, realpathSync(checkout)]) {
    const found = worktreeListAnswer(registry.toolRecords(), { path });
    assert.deepEqual(found.workers.map(w => [w.workerId, w.path]), [[ready, checkout]]);
    assert.deepEqual(found.operations.map(op => op.id), ['op-3']);
  }
  const none = worktreeListAnswer(registry.toolRecords(), { path: join(root, 'elsewhere') });
  assert.deepEqual([none.workers, none.operations, none.creations], [[], [], []]);

  // Deleting removes the worktree but leaves the receipt an agent has to check.
  store.delete('workers', ready);
  const deleted = worktreeListAnswer(registry.toolRecords(), { workerId: ready });
  assert.deepEqual(deleted.workers, []);
  assert.deepEqual(deleted.operations.map(op => op.id), ['op-3']);
});

test('create and lifecycle answers carry one receipt and one worktree', t => {
  const { registry, ids, close } = fixture(300);
  t.after(close);
  const records = registry.toolRecords();
  const creation = { repoId: 'repo', workerId: ids[0]!, state: 'creating' as const };
  const created = worktreeReceiptAnswer(records, { creation });
  assert.ok(JSON.stringify(created).length < 2000);
  assert.deepEqual(created.creation, creation);
  assert.deepEqual(created.workers.map(w => w.workerId), [ids[0]]);
  assert.ok(created.nextWorkerId);
  const operation = records.operations.find(op => op.id === 'op-1')!;
  const managed = worktreeReceiptAnswer(records, { operation });
  assert.ok(JSON.stringify(managed).length < 2000);
  assert.equal(managed.operation!.id, 'op-1');
  assert.deepEqual(managed.workers.map(w => w.workerId), [ids[1]]);
});
