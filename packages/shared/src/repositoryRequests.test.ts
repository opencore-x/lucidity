import test from 'node:test';
import assert from 'node:assert/strict';
import { RepositoryPendingCountSchema } from './repositoryRequests.js';

test('pending counts accept older APIs and preserve repository counts from newer APIs', () => {
  assert.deepEqual(RepositoryPendingCountSchema.parse({ pending: 2 }), { pending: 2 });
  const counts = { pending: 2, repositories: [{ repoId: 'opencore/lucidity', pending: 2 }] };
  assert.deepEqual(RepositoryPendingCountSchema.parse(counts), counts);
  assert.equal(RepositoryPendingCountSchema.safeParse({ pending: 2, repositories: [{ repoId: 'repo', pending: -1 }] }).success, false);
});
