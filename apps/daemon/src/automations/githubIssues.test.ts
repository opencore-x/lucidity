import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeIssues } from './githubIssues.js';

const issue = (number: number, body = 'body') => ({
  number, title: `Issue ${number}`, body, url: `https://github.com/o/r/issues/${number}`, updatedAt: '2026-11-02T00:00:00Z',
  labels: [{ name: 'bug' }],
  comments: [1, 2, 3, 4, 5, 6].map((n) => ({ author: { login: 'a' }, body: `comment ${n}` })),
});

test('issues keep their labels and only the newest comments', () => {
  const { issues, omitted } = JSON.parse(summarizeIssues([issue(1)]));
  assert.equal(omitted, 0);
  assert.deepEqual(issues[0].labels, ['bug']);
  assert.equal(issues[0].comments.length, 5);
  assert.equal(issues[0].comments[0].body, 'comment 2');
});

test('a long list reports how many issues did not fit', () => {
  const many = Array.from({ length: 100 }, (_, n) => issue(n, 'x'.repeat(2000)));
  const { issues, omitted } = JSON.parse(summarizeIssues(many));
  assert.ok(issues.length < 100);
  assert.equal(issues.length + omitted, 100);
  assert.ok(summarizeIssues(many).length < 62_000);
});
