import test from 'node:test';
import assert from 'node:assert/strict';
import { CodingActivityLink, activityLinkMatches } from './link';
test('activity links require an account, computer and exact main/worktree target', () => {
  const target = CodingActivityLink.parse({ account: 'user', computer: 'mac', repo: 'my-repo', worker: 'main' });
  assert.equal(activityLinkMatches(target, 'user', 'mac'), true);
  assert.equal(activityLinkMatches(target, 'other', 'mac'), false);
  assert.equal(activityLinkMatches(target, 'user', 'another-mac'), false);
  assert.equal(CodingActivityLink.safeParse({ ...target, worker: '../' }).success, false);
  assert.equal(CodingActivityLink.safeParse({ ...target, account: ['user', 'other'] }).success, false);
  assert.equal(CodingActivityLink.safeParse({ ...target, repo: '' }).success, false);
});
