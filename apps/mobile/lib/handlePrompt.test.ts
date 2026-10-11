import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleCandidates,
  shouldOfferHandle,
  HANDLE_PROMPT_INTERVAL_MS,
  HANDLE_PROMPT_MAX_DISMISSALS,
} from './handlePrompt';

test('offers the first name, then first and last together, then the email name', () => {
  assert.deepEqual(handleCandidates({ name: 'Ankit Sejwal', email: 'dev+x@opencore.in' }), [
    'ankit', 'ankitsejwal', 'dev', 'ankit2', 'ankit3', 'ankit4',
  ]);
});

test('skips names that cannot be handles and never offers a reserved word', () => {
  assert.deepEqual(handleCandidates({ name: 'Al', email: 'al.b@x.io' }), ['alb', 'alb2', 'alb3', 'alb4']);
  assert.deepEqual(handleCandidates({ name: 'Settings', email: null }), []);
  assert.deepEqual(handleCandidates({ name: 'Zoë Müller-Lang' })[0], 'zoe');
  assert.ok(handleCandidates({ name: 'Bartholomew Featherstonehaugh' }).every((h) => h.length <= 20));
  assert.deepEqual(handleCandidates({}), []);
});

test('offers itself once per session, weekly, and stops after three dismissals', () => {
  const base = { hasHandle: false, hasOnboarded: true, shownThisSession: false, dismissCount: 0, lastDismissedAt: null, now: 1_000_000_000 };
  assert.equal(shouldOfferHandle(base), true);
  assert.equal(shouldOfferHandle({ ...base, hasHandle: true }), false);
  assert.equal(shouldOfferHandle({ ...base, hasOnboarded: false }), false);
  assert.equal(shouldOfferHandle({ ...base, shownThisSession: true }), false);
  const dismissed = { ...base, dismissCount: 1, lastDismissedAt: base.now };
  assert.equal(shouldOfferHandle({ ...dismissed, now: base.now + HANDLE_PROMPT_INTERVAL_MS - 1 }), false);
  assert.equal(shouldOfferHandle({ ...dismissed, now: base.now + HANDLE_PROMPT_INTERVAL_MS }), true);
  assert.equal(shouldOfferHandle({ ...dismissed, dismissCount: HANDLE_PROMPT_MAX_DISMISSALS, now: base.now * 2 }), false);
});
