import test from 'node:test';
import assert from 'node:assert/strict';
import { observeChatTurn, observeTurn } from './observedTurn';

test('Code and unidentified output cannot enter general chat', () => {
  const messages: Parameters<typeof observeChatTurn>[0] = [];
  const event = { type: 'delta' as const, requestId: 'remote', text: 'Answer' };
  assert.equal(observeChatTurn(messages, event, 2, { kind: 'code' }), messages);
  assert.equal(observeChatTurn(messages, event, 2), messages);
  assert.equal(observeChatTurn(messages, event, 2, { kind: 'ask' })[0]?.text, 'Answer');
});

test('an attachment-only reply from another device survives replay and completion', () => {
  const artifact = { id: 'a'.repeat(64), path: 'Artifacts/output.pdf', name: 'output.pdf', size: 20, mediaType: 'application/pdf' };
  const event = { type: 'artifact' as const, requestId: 'remote', artifact };
  let messages = observeTurn([], event, 1);
  messages = observeTurn(messages, event, 1);
  messages = observeTurn(messages, event, 2);
  messages = observeTurn(messages, { type: 'done', requestId: 'remote', text: '' }, 3);
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0]!.artifacts, [artifact]);
  assert.equal(messages[0]!.state, 'done');
  assert.equal(messages[0]!.observed, true);
});
test('observed output deduplicates replay and resolves an approval once', () => {
  const delta = { type: 'delta' as const, requestId: 'turn', text: 'hello' };
  let messages = observeTurn([], delta, 1);
  messages = observeTurn(messages, delta, 1);
  assert.equal(messages[0]!.text, 'hello');
  messages = observeTurn(
    messages,
    { type: 'approval_request', requestId: 'turn', id: 'approval', toolName: 'Bash' },
    2
  );
  assert.equal(messages[0]!.approvals?.length, 1);
  messages = observeTurn(
    messages,
    { type: 'approval_resolved', requestId: 'turn', id: 'approval' },
    3
  );
  assert.equal(messages[0]!.approvals?.length, 0);
  messages = observeTurn(messages, { type: 'done', requestId: 'turn', text: 'finished' }, 4);
  assert.equal(messages[0]!.observed, true);
  assert.equal(messages[0]!.state, 'done');
  assert.equal(messages.filter((message) => message.role === 'user').length, 0);
});

test('another device sees the same saved turn timing', () => {
  const requestId = '01900000-0000-7000-8000-000000000088';
  let messages = observeTurn([], { type: 'queue_state', state: 'running', requestId, at: 10_000 }, 1);
  messages = observeTurn(messages, { type: 'done', requestId, text: 'Done', at: 70_000 }, 2);
  assert.equal(messages.at(-1)?.startedAt, 10_000);
  assert.equal(messages.at(-1)?.finishedAt, 70_000);
});
