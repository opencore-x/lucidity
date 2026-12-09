import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkerWorkspace, WorkspaceSnapshot } from '@lucidity/shared';
import { confirmWorktreeDelete, deleteWorktreePrompt } from './worktreeDelete';

const worker = { workerId: 'w1', title: 'Fix search', baseRef: 'origin/dev' } as WorkerWorkspace;
const gone: WorkspaceSnapshot = { workers: [] };
const kept: WorkspaceSnapshot = { workers: [worker] };
const holdsWork: WorkspaceSnapshot = { ...kept, unmerged: { commits: 2, uncommitted: false } };

function run(answers: boolean[], replies: WorkspaceSnapshot[]) {
  const asked: [string, string][] = [];
  const sent: boolean[] = [];
  const result = confirmWorktreeDelete({
    worker,
    ask: async (title, message) => {
      asked.push([title, message]);
      return answers[asked.length - 1]!;
    },
    send: async (force) => {
      sent.push(force);
      return replies[sent.length - 1]!;
    },
  });
  return { result, asked, sent };
}

test('nothing is sent until the first question is answered yes', async () => {
  const flow = run([false], []);
  assert.equal(await flow.result, undefined);
  assert.equal(flow.asked[0]![0], 'Delete Fix search?');
  assert.match(flow.asked[0]![1], /cannot be undone/);
  assert.deepEqual(flow.sent, []);
});

test('a worktree with nothing to lose is asked about once and never forced', async () => {
  const flow = run([true], [gone]);
  assert.equal(await flow.result, gone);
  assert.equal(flow.asked.length, 1);
  assert.deepEqual(flow.sent, [false]);
});

test('unmerged work is only forced after a second yes', async () => {
  const refused = run([true, false], [holdsWork]);
  assert.equal(await refused.result, undefined);
  assert.deepEqual(refused.sent, [false]);
  assert.deepEqual(refused.asked[1], [
    'Unmerged work',
    "This worktree has 2 commits that aren't in dev. Delete anyway?",
  ]);

  const agreed = run([true, true], [holdsWork, gone]);
  assert.equal(await agreed.result, gone);
  assert.deepEqual(agreed.sent, [false, true]);
});

test('a computer that keeps the worktree is reported, not treated as deleted', async () => {
  await assert.rejects(run([true], [kept]).result, /kept this worktree/);
  await assert.rejects(run([true, true], [holdsWork, holdsWork]).result, /kept this worktree/);
});

test('the second question names the branch the worktree started from', () => {
  const three = { commits: 3, uncommitted: false };
  assert.match(deleteWorktreePrompt(three, 'origin/release/2.0'), /aren't in release\/2\.0\./);
  assert.match(deleteWorktreePrompt(three, 'origin/main'), /aren't in main\./);
  for (const unknown of [undefined, 'HEAD'])
    assert.match(deleteWorktreePrompt(three, unknown), /aren't in its base branch\./);
  assert.equal(
    deleteWorktreePrompt({ commits: 1, uncommitted: true }, 'origin/dev'),
    "This worktree has 1 commit that isn't in dev, and uncommitted files. Delete anyway?"
  );
  assert.match(deleteWorktreePrompt({ commits: 0, uncommitted: true }), /uncommitted files/);
});
