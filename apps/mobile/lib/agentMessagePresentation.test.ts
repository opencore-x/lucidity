import test from 'node:test';
import assert from 'node:assert/strict';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { agentCardContent, agentMessageMeta, agentMessageTime, relativeMessageTime, visibleCodeAgentMessages } from './agentMessagePresentation';

const requestId = '01900000-0000-7000-8000-000000000007';
test('handoff times use durable UUID creation time and match desktop wording', () => {
  const at = agentMessageTime(requestId)!;
  assert.equal(at, parseInt('019000000000', 16));
  for (const id of [undefined, 'legacy', 'u-123', '01900000-0000-4000-8000-000000000007']) assert.equal(agentMessageTime(id), undefined);
  for (const [minutes, expected] of [[-1, 'Just now'], [0, 'Just now'], [1, '1 min ago'], [59, '59 min ago'], [60, '1 hr ago'], [420, '7 hr ago'], [1440, '1 day ago'], [2880, '2 days ago']] as const)
    assert.equal(relativeMessageTime(at, at + minutes * 60_000), expected);
});
test('metadata retains source and approval or continuation context without inventing a time', () => {
  const handoff = { sender: 'First-time setup and login', message: 'Review this' };
  assert.equal(agentMessageMeta(handoff, 0, 7 * 3600_000), 'Agent · First-time setup and login · 7 hr ago');
  assert.equal(agentMessageMeta({ ...handoff, kind: 'team-request' }, undefined, 0), 'Agent · First-time setup and login · Approved by you');
  assert.equal(agentMessageMeta({ ...handoff, continuationOf: requestId }, undefined, 0), 'Linked continuation · First-time setup and login');
});

test('only a projected report can attribute a saved outcome header to a worker', () => {
  const text = 'Release review · Reply received\n\n**Ready.** See [PR #857](https://example.org/pull/857).';
  const report = { text, linkedAgentReply: true, linkedAgentHandoffId: requestId };
  assert.deepEqual(agentCardContent(report), { label: 'Release review · Reply received', body: text.split('\n\n')[1] });
  assert.deepEqual(agentCardContent({ ...report, linkedAgentHandoffId: undefined }), { label: 'Agent report', body: text });
  assert.equal(agentCardContent({ text }), undefined);
});

test('only a generated continuation prompt with matching provenance is hidden', () => {
  const sender = 'Release "review"';
  const handoff = { sender: 'Lucidity', message: '', continuationOf: requestId };
  for (const prefix of ['Another agent replied', 'A request to another agent was cancelled', 'Another agent could not finish']) {
    const text = `${prefix}: ${JSON.stringify(sender)}, request ${requestId} (round 2 of 3, first request ${requestId}).`;
    const agentHandoff = { ...handoff, message: text };
    const prompt: AskMessage = { id: 'prompt', role: 'user', text, agentHandoff };
    const visible: AskMessage[] = [
      { ...prompt, id: 'mismatched-id', agentHandoff: { ...agentHandoff, continuationOf: `${requestId}0` } },
      { ...prompt, id: 'mismatched-text', agentHandoff: handoff },
      { ...prompt, id: 'user-text', agentHandoff: undefined },
      { ...prompt, id: 'reply', role: 'lucid' },
    ];
    assert.deepEqual(visibleCodeAgentMessages([prompt, ...visible]), visible);
  }
  for (const text of [`Another agent replied: "invalid\\q", request ${requestId}.`, 'Inspect **the release**.']) {
    const prompt: AskMessage = { id: 'prompt', role: 'user', text, agentHandoff: { ...handoff, message: text } };
    assert.deepEqual(visibleCodeAgentMessages([prompt]), [prompt]);
  }
});

test('repeat receipts fold by linked handoff and payload while independent matching reports stay visible', () => {
  const first: AskMessage = { id: 'first', role: 'lucid', linkedAgentReply: true, linkedAgentHandoffId: requestId, text: 'Same report' };
  const second = { ...first, id: 'second', linkedAgentHandoffId: '01900000-0000-7000-8000-000000000008' };
  const continuation: AskMessage = { id: 'continuation', role: 'lucid', text: first.text };
  const updated = { ...first, id: 'updated', text: 'Same report, plus a queue blocker.' };
  const replay = { ...first, id: 'replayed' };
  const saved = [first, second, continuation, replay, updated];
  assert.deepEqual(visibleCodeAgentMessages(saved), [first, second, continuation, updated]);
  assert.equal(saved[3], replay);
});
