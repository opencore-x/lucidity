import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkerWorkspace } from '@lucidity/shared';
import { searchArchivedWorktrees } from './archivedWorktrees';
const workers = [
  { workerId: 'one', title: 'Fix chat', branch: 'fix/keyboard', updatedAt: '2026-10-20T00:00:00Z' },
  { workerId: 'two', title: 'Fix chat', branch: 'fix/search', updatedAt: '2026-10-25T00:00:00Z' },
  { workerId: 'three', title: 'Offline recovery', updatedAt: '2026-10-22T00:00:00Z' },
] as WorkerWorkspace[];
test('search matches title and branch terms without dropping duplicate titles', () => {
  assert.deepEqual(
    searchArchivedWorktrees(workers, ' FIX chat ').map((w) => w.workerId),
    ['two', 'one']
  );
  assert.deepEqual(
    searchArchivedWorktrees(workers, 'CHAT keyboard').map((w) => w.workerId),
    ['one']
  );
  assert.equal(searchArchivedWorktrees(workers, 'missing').length, 0);
});
test('empty search sorts all rows by newest activity without mutating server order', () => {
  assert.deepEqual(
    searchArchivedWorktrees(workers, ' ').map((w) => w.workerId),
    ['two', 'three', 'one']
  );
  assert.equal(workers[0].workerId, 'one');
});
