import test from 'node:test';
import assert from 'node:assert/strict';
import { workerHistory, workerRunMessages } from './workerHistory';

test('replayed worker history preserves tools, final output and diff without duplicating the prompt', () => {
  const run = {
    requestId: 'run',
    prompt: 'fix it',
    terminated: true,
    frames: [
      { seq: 1, type: 'accepted' },
      { seq: 2, type: 'delta', text: 'Checking files' },
      { seq: 3, type: 'tool_call', name: 'Read', phase: 'start' },
      {
        seq: 4,
        type: 'code_result',
        branch: 'feature',
        diff: '+fix',
        mode: 'worktree',
      },
      { seq: 5, type: 'done', text: 'Fixed' },
    ],
  };
  const cached = workerRunMessages(run);
  const messages = workerHistory({ workers: [], runs: [run] }, cached);
  assert.equal(messages.length, 2);
  assert.equal(messages[1]?.text, 'Fixed');
  assert.equal(messages[1]?.diff, '+fix');
  assert.deepEqual(messages[1]?.tools, [{ name: 'Read', afterChars: 14 }]);
  assert.equal(messages[1]?.lastSeq, 5);
  assert.deepEqual(
    workerHistory({ workers: [], runs: [run] }, messages),
    messages,
  );
});

test('an older snapshot cannot replace newer live output or discard an unsent message', () => {
  const run = {
    requestId: 'run',
    prompt: 'work',
    terminated: false,
    frames: [{ seq: 1, type: 'delta', text: 'old' }],
  };
  const cached = workerRunMessages(run);
  cached[1] = { ...cached[1]!, text: 'new output', lastSeq: 2 };
  cached.push({ id: 'draft', role: 'user', text: 'next message' });
  const messages = workerHistory({ workers: [], runs: [run] }, cached);
  assert.equal(messages[1]?.text, 'new output');
  assert.equal(messages.at(-1)?.text, 'next message');
});

test('imported legacy history remains alongside subsequent durable runs', () => {
  const messages = workerHistory(
    {
      workers: [],
      legacyMessages: [{ id: 'legacy', role: 'lucid', text: 'Earlier answer' }],
      runs: [
        {
          requestId: 'new',
          prompt: 'continue',
          terminated: true,
          frames: [{ seq: 1, type: 'error', message: 'Model unavailable' }],
        },
      ],
    },
    [],
  );
  assert.equal(messages.length, 3);
  assert.equal(messages[0]?.text, 'Earlier answer');
  assert.equal(messages[2]?.state, 'error');
  assert.equal(messages[2]?.note, 'Model unavailable');
});


test('a replayed handoff stays before its turn and does not switch providers again', async () => {
  const { pendingSwitch } = await import('./providerHandoff');
  const run = { requestId: 'switched', prompt: 'continue', terminated: true,
    handoff: { from: 'codex' as const, to: 'claude' as const }, frames: [{ seq: 1, type: 'done', text: 'Continued' }] };
  const cached = [{ id: 'pending', role: 'notice' as const, text: 'switch', handoff: run.handoff }, ...workerRunMessages(run).slice(1)];
  const messages = workerHistory({ workers: [], runs: [run] }, cached);
  assert.equal(messages.length, 3);
  assert.equal(messages[0]?.role, 'notice');
  assert.equal(pendingSwitch(messages), undefined);
});
