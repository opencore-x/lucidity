import assert from 'node:assert/strict';
import test from 'node:test';
import { assertRetryEvidence, FixtureSendChecks, scopedStatusStage } from './retryEvidence.js';

const saved = { id: 'target', repoId: 'repo', workerId: 'worker', expectedConversationRevision: '3' };
const query = { requestId: saved.id, repoId: saved.repoId, workerId: saved.workerId };
const missing = { requestId: saved.id, state: 'missing', revision: saved.expectedConversationRevision };
const marks = (...stages: string[]) => stages.map((stage, ms) => ({ id: saved.id, stage, ms }));

test('two scoped missing receipts before restored control allow one retry', () => {
  const stage = scopedStatusStage(saved, query, missing);
  assert.equal(stage, 'statusMissing');
  const trace = marks('attempt', 'beforeCommitPaused', stage, 'fixtureControlHeld', stage, 'fixtureControlRestored', 'attempt');
  assert.doesNotThrow(() => assertRetryEvidence(trace, saved.id, trace.length - 1));
});

test('invalid, foreign, stale or absent receipts cannot authorize a resend', () => {
  const invalid = [
    scopedStatusStage(undefined, query, missing),
    scopedStatusStage(saved, { ...query, requestId: 'other' }, missing),
    scopedStatusStage(saved, { ...query, repoId: 'other' }, missing),
    scopedStatusStage(saved, { ...query, workerId: 'other' }, missing),
    scopedStatusStage(saved, query, undefined),
    scopedStatusStage(saved, query, { ...missing, requestId: 'other' }),
    scopedStatusStage(saved, query, { ...missing, revision: '2' }),
    scopedStatusStage(saved, query, { ...missing, revision: undefined }),
    scopedStatusStage(saved, query, { ...missing, state: 'accepted' }),
    scopedStatusStage(saved, query, { ...missing, state: 'unavailable' }),
  ];
  assert.ok(invalid.every(stage => stage !== 'statusMissing'));
  for (const evidence of [[], invalid]) {
    assert.throws(() => assertRetryEvidence(marks('attempt', 'dropped', ...evidence), saved.id), /matching explicit missing/);
  }
  assert.throws(() => assertRetryEvidence(marks('attempt', 'statusMissing', 'beforeCommitPaused'), saved.id), /after the fault/);
  assert.throws(() => assertRetryEvidence(marks('attempt', 'dropped', 'attempt', 'statusMissing'), saved.id, 2), /before the send/);
  assert.throws(() => assertRetryEvidence(marks('attempt', 'dropped', 'statusMissing', 'attempt'), saved.id), /before the send/);
});

test('the driver receives the original assert even if delivery catches the send exception', () => {
  const checks = new FixtureSendChecks();
  const failure = new assert.AssertionError({ message: 'No matching missing receipt' });
  assert.throws(() => checks.run(() => { throw failure; }), error => error === failure);
  assert.throws(() => checks.check(), error => error === failure);
});
