import test from 'node:test';
import assert from 'node:assert/strict';
import { providerRetryFromFrame, providerRetrySecondsLeft, providerRetryText } from './providerRetry.js';

test('a retry frame is read, and a malformed one is not', () => {
  assert.deepEqual(providerRetryFromFrame({ attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude' }),
    { attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude' });
  // A kind or provider this build does not know is dropped, not rejected.
  assert.deepEqual(providerRetryFromFrame({ attempt: 1, maxRetries: 3, retryInMs: 0, kind: 'newer', provider: 'other' }),
    { attempt: 1, maxRetries: 3, retryInMs: 0 });
  for (const bad of [{}, { attempt: 0, maxRetries: 3, retryInMs: 1 }, { attempt: 4, maxRetries: 3, retryInMs: 1 },
    { attempt: 1, maxRetries: 3, retryInMs: -1 }, { attempt: '1', maxRetries: 3, retryInMs: 1 }, { attempt: 1.5, maxRetries: 3, retryInMs: 1 }])
    assert.equal(providerRetryFromFrame(bad), undefined);
});

test('the status line names what is happening and counts down', () => {
  const connection = { attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection' as const, provider: 'claude' as const };
  assert.equal(providerRetryText(connection, 39), 'Can’t reach Claude, retrying (8 of 10) in 39s');
  assert.equal(providerRetryText(connection, 0), 'Can’t reach Claude, retrying (8 of 10) now');
  assert.equal(providerRetryText({ ...connection, kind: 'busy' }, 5), 'Claude is busy, retrying (8 of 10) in 5s');
  assert.equal(providerRetryText({ ...connection, kind: 'usage_limit' }, 5), 'Claude is rate limited, retrying (8 of 10) in 5s');
  assert.equal(providerRetryText({ attempt: 1, maxRetries: 2, retryInMs: 0 }, 1), 'The agent hit an error, retrying (1 of 2) in 1s');
  assert.equal(providerRetrySecondsLeft(connection, 1_000, 1_000), 39);
  assert.equal(providerRetrySecondsLeft(connection, 1_000, 1_500), 39);
  assert.equal(providerRetrySecondsLeft(connection, 1_000, 40_000), 0);
  assert.equal(providerRetrySecondsLeft(connection, 1_000, 99_000), 0);
});
