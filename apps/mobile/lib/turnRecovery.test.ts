import assert from 'node:assert/strict';
import test from 'node:test';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { appendTurnDeltas, canResendTurn } from './chat-transcript';
import { needsReplyRecovery, prepareTurnReplay, restoreCachedTurn, settleReplyRecovery } from './turnRecovery';

const now = Date.UTC(2026, 10, 21);
const partial: AskMessage = {
  id: 'daemon-reply', requestId: 'durable-receipt', role: 'lucid',
  text: 'I will check the changes', tools: [{ name: 'Shell', afterChars: 24 }],
  lastSeq: 8, startedAt: now - 60_000, state: 'incomplete',
};

test('a scoped replay timeout preserves a history-confirmed reply and linked reports', () => {
  const interrupted = { ...partial, state: 'interrupted' as const };
  assert.deepEqual(settleReplyRecovery(interrupted), partial);
  const finished = { ...partial, state: 'done' as const, replySourceId: 'receipt:reply', text: '', tools: [] };
  assert.equal(settleReplyRecovery(finished), finished);
  assert.equal(needsReplyRecovery(finished, now), false);
  assert.equal(needsReplyRecovery({ ...interrupted, linkedAgentReply: true }, now), false);
});

test('partial replies recover without offering to execute the prompt again', () => {
  assert.equal(needsReplyRecovery(partial, now), true);
  assert.equal(canResendTurn(partial), false);
  assert.equal(needsReplyRecovery({ ...partial, text: '', tools: [] }, now), true);
  for (const state of ['done', 'cancelled', 'error'] as const)
    assert.equal(needsReplyRecovery({ ...partial, state }, now), false);
  assert.equal(canResendTurn({ ...partial, state: 'error' }), true);
  assert.equal(needsReplyRecovery({ ...partial, observed: true }, now), false);
});

test('rehydration retains daemon-generated IDs, partial output and sequence position', () => {
  const restored = restoreCachedTurn({ ...partial, state: 'streaming' }, now)!;
  assert.equal(restored.state, 'interrupted');
  assert.equal(restored.requestId, partial.requestId);
  assert.equal(restored.lastSeq, 8);
  assert.equal(restored.text, partial.text);
  assert.deepEqual(restored.tools, partial.tools);
  assert.equal(needsReplyRecovery(restored, now), true);
});

test('expired turn logs retain their receipts for durable workspace history', () => {
  const old = { ...partial, startedAt: now - 48 * 60 * 60_000, state: 'streaming' as const };
  const restored = restoreCachedTurn(old, now)!;
  assert.equal(restored.state, 'incomplete');
  assert.equal(restored.requestId, partial.requestId);
  assert.equal(needsReplyRecovery(restored, now), false, 'do not repeatedly pull expired short-term logs');
  assert.equal(restoreCachedTurn({ ...old, text: '', tools: [] }, now)?.requestId, partial.requestId);
});

test('local and UUIDv7 timestamps bound settled pulls without assuming the display ID format', () => {
  const fresh = { ...partial, startedAt: undefined, id: `l-${now - 1_000}` };
  assert.equal(needsReplyRecovery(fresh, now), true);
  assert.equal(needsReplyRecovery({ ...fresh, id: 'l-1000' }, now), false);
  const hex = (now - 1_000).toString(16).padStart(12, '0');
  const requestId = `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-000000000000`;
  assert.equal(needsReplyRecovery({ ...fresh, id: `${requestId}:reply`, requestId }, now), true);
  assert.equal(needsReplyRecovery({ ...fresh, id: 'unknown', requestId: undefined }, now), false);
});

test('unsent legacy queued drafts remain explicit failures, while received queue entries stay queued', () => {
  const queued = { ...partial, text: '', tools: [], state: 'queued' as const };
  assert.equal(restoreCachedTurn(queued, now)?.state, 'queued');
  const unsent = restoreCachedTurn({ ...queued, requestId: undefined }, now)!;
  assert.equal(unsent.state, 'error');
  assert.equal(needsReplyRecovery(unsent, now), false);
  assert.equal(canResendTurn(unsent), true);
});

test('legacy partials rebuild once on replay, without duplicating tokens or clearing newer history', () => {
  const prepare = prepareTurnReplay(true);
  const legacy = { ...partial, lastSeq: undefined };
  // React can run an updater again; preparation must produce the same result.
  assert.deepEqual(prepare(legacy), prepare(legacy));
  const queued = { ...prepare(legacy), lastSeq: 1, state: 'streaming' as const };
  const first = appendTurnDeltas(queued, [{ text: 'Saved ', seq: 2 }], prepare);
  assert.equal(first.text, 'Saved ');
  const next = appendTurnDeltas(first, [{ text: 'reply', seq: 3 }], prepare);
  assert.equal(next.text, 'Saved reply');
  assert.equal(appendTurnDeltas(next, [{ text: 'reply', seq: 3 }], prepare), next);
  const racingHistory = appendTurnDeltas(partial, [{ text: ' and finished', seq: 9 }], prepareTurnReplay(true));
  assert.equal(racingHistory.text, partial.text + ' and finished');
});
