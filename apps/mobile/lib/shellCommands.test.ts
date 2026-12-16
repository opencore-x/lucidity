import assert from 'node:assert/strict';
import test from 'node:test';
import type { ShellCommand, WorkspaceIOOperation } from '@lucidity/shared';
import { runShellCommand, shellDraftCommand, shellStatus, shellWorkspaceIO } from './shellCommands';

const id = '01900000-0000-7000-8000-000000000001';
const workerId = '01900000-0000-7000-8000-000000000002';
const attempt = { id, command: 'git status', expectedRevision: '4' };
const missing = { state: 'missing', id, revision: '4' };
const running: ShellCommand = { id, command: attempt.command, state: 'running', output: '', startedAt: 1, truncated: false };
const done: ShellCommand = { ...running, output: 'On branch dev\n', state: 'done', exitCode: 0, finishedAt: 2 };

test('bang forms keep internal shell whitespace and normal prompts stay separate', () => {
  for (const draft of ['!git status', '! git status', ' \n  ! git status  '])
    assert.equal(shellDraftCommand(draft), 'git status');
  assert.equal(shellDraftCommand('!printf "%s %s" "a" "b"\ngit status'), 'printf "%s %s" "a" "b"\ngit status');
  assert.equal(shellDraftCommand('! '), '');
  for (const draft of ['', 'Explain !git status', '/help', 'Do this!'])
    assert.equal(shellDraftCommand(draft), undefined);
});

test('shell reads, starts and stops target either Main or the selected worktree', () => {
  const repoId = 'example/repo';
  const operation = { action: 'shellStart', ...attempt } as const;
  assert.deepEqual(shellWorkspaceIO({ repoId, revision: '4' }, operation), { repoId, checkout: true, operation });
  for (const op of [{ ...operation, expectedRevision: '0' }, { action: 'shellList' }, { action: 'shellStop', id }] as const)
    assert.deepEqual(shellWorkspaceIO({ repoId, workerId, revision: '0' }, op), { repoId, workerId, operation: op });
});

test('a lost start response uses the same receipt and never resubmits', async () => {
  const actions: WorkspaceIOOperation[] = [];
  let dispatched = false;
  const result = await runShellCommand(async op => {
    actions.push(op);
    if (actions.length === 1) return missing;
    assert.equal(dispatched, true);
    if (op.action === 'shellStart') throw new Error('Disconnected');
    return { state: 'recorded', id, revision: '4', command: done };
  }, attempt, () => { dispatched = true; });
  assert.deepEqual(actions, [
    { action: 'shellReceipt', ...attempt }, { action: 'shellStart', ...attempt }, { action: 'shellReceipt', ...attempt },
  ]);
  assert.deepEqual(result, done);
  assert.equal(shellStatus(done), 'Exit 0');
  assert.equal(shellStatus({ ...done, state: 'failed', exitCode: 7 }), 'Exit 7');
  assert.equal(shellStatus({ ...done, state: 'cancelled' }), 'Stopped');
});

test('uncertain, stale-revision and changed-draft attempts never replay a start', async () => {
  let starts = 0;
  const io = async (op: WorkspaceIOOperation) => {
    if (op.action === 'shellStart') { starts++; throw new Error('Lost reply'); }
    return missing;
  };
  assert.equal(await runShellCommand(io, attempt, () => {}), undefined);
  await assert.rejects(runShellCommand(io, attempt, () => { throw new Error('Draft changed'); }), /Draft changed/);
  await assert.rejects(runShellCommand(io, { ...attempt, expectedRevision: '5' }, () => assert.fail()), /could not verify/);
  assert.equal(starts, 1);
});
