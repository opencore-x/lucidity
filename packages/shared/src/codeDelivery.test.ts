import assert from 'node:assert/strict';
import test from 'node:test';
import { codeReceiptDecision, unconfirmedCodeError } from './codeDelivery.js';

test('a resend requires a matching missing receipt and the saved revision', () => {
  const missing = { requestId: 'item', revision: '4', state: 'missing' as const };
  assert.equal(codeReceiptDecision(undefined, 'item', '4'), 'invalid');
  assert.equal(codeReceiptDecision(missing, 'other', '4'), 'invalid');
  assert.equal(codeReceiptDecision(missing, 'item', '3'), 'changed');
  assert.equal(codeReceiptDecision(missing, 'item', '4'), 'resend');
  assert.equal(codeReceiptDecision({ ...missing, state: 'unavailable' }, 'item', '4'), 'unavailable');
});

test('an accepted receipt can distinguish the old revision and verify an exact payload', () => {
  const accepted = { requestId: 'item', revision: '5', state: 'accepted' as const, requestDigest: 'fingerprint' };
  assert.equal(codeReceiptDecision(accepted, 'item', '4', 'different'), 'conflict');
  assert.equal(codeReceiptDecision(accepted, 'item', '4', 'fingerprint'), 'accepted-previous-revision');
  assert.equal(codeReceiptDecision(accepted, 'item', '5', 'fingerprint'), 'accepted');
  assert.equal(unconfirmedCodeError('daemon_updating'), 'waiting');
  assert.equal(unconfirmedCodeError('disk_full'), 'storage-blocked');
  assert.equal(unconfirmedCodeError('interrupted_unknown'), 'failed');
});
