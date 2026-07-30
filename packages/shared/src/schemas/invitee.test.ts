import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyInvitee } from './projectMember.js';

test('classifies a bare handle', () => {
  assert.deepEqual(classifyInvitee('bob_t'), { kind: 'handle', handle: 'bob_t' });
});

test('classifies an @-prefixed handle, canonicalising it', () => {
  assert.deepEqual(classifyInvitee('@Bob_T'), { kind: 'handle', handle: 'bob_t' });
  assert.deepEqual(classifyInvitee('  @bob_t '), { kind: 'handle', handle: 'bob_t' });
});

test('an email is never mistaken for a handle', () => {
  // The whole reason handle is tried first is safe: HANDLE_PATTERN allows no '@' and no
  // '.', so no address can slip through as a handle. This is the case that would silently
  // send an email to a handle lookup and 404 for the wrong reason.
  assert.deepEqual(classifyInvitee('bob@example.test'), {
    kind: 'email',
    email: 'bob@example.test',
  });
  assert.deepEqual(classifyInvitee('Bob.T@Example.TEST'), {
    kind: 'email',
    email: 'bob.t@example.test',
  });
});

test('a reserved handle falls through rather than resolving', () => {
  // '@lucid' is unclaimable, so treating it as a handle would look up a row that can't
  // exist. It isn't an email either, so the answer is "neither" — a 400, not a 404.
  assert.equal(classifyInvitee('lucid'), null);
  assert.equal(classifyInvitee('@admin'), null);
});

test('garbage is neither', () => {
  for (const bad of ['!!!', '', '  ', 'ab', 'has spaces', '@', 'no-at-sign.com']) {
    assert.equal(classifyInvitee(bad), null, `${JSON.stringify(bad)} should classify as null`);
  }
});

test('a too-long handle is not silently truncated', () => {
  // 21 chars — over the ceiling. Must be rejected outright rather than trimmed to
  // something that resolves to a different person.
  assert.equal(classifyInvitee('a'.repeat(21)), null);
  assert.deepEqual(classifyInvitee('a'.repeat(20)), {
    kind: 'handle',
    handle: 'a'.repeat(20),
  });
});
