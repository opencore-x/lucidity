import test from 'node:test';
import assert from 'node:assert/strict';
import { retryLine, type RetryNotice } from './retryStatus';

const retry: RetryNotice = { attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude', at: 1_000, seq: 12 };

test('the retry line shows while the retry is the latest frame, and counts down', () => {
  assert.equal(retryLine({ retrying: retry, lastSeq: 12 }, 1_000), 'Can’t reach Claude, retrying (8 of 10) in 39s');
  assert.equal(retryLine({ retrying: retry, lastSeq: 12 }, 21_000), 'Can’t reach Claude, retrying (8 of 10) in 19s');
  assert.equal(retryLine({ retrying: retry, lastSeq: 12 }, 60_000), 'Can’t reach Claude, retrying (8 of 10) now');
});

test('the retry line is gone once the turn moves on, and absent without one', () => {
  assert.equal(retryLine({ retrying: retry, lastSeq: 13 }), undefined);
  assert.equal(retryLine({ retrying: { ...retry, seq: undefined }, lastSeq: undefined }), undefined);
  assert.equal(retryLine({ lastSeq: 12 }), undefined);
});
