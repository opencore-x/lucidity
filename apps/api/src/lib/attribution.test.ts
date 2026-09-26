import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveAuthorKind, sourceForAuthorKind, providerForAuthorKind, agentDetailsForAuthorKind } from './attribution.js';

test('a Clerk session can never claim agent authorship', () => {
  // The anti-impersonation case, and the reason this is a pure function: it can't be
  // exercised over HTTP without forging a Clerk JWT. Before the derivation existed the
  // route spread the client's `source` into the row, so anything holding a user's session
  // could post a comment signed as Lucid.
  assert.equal(deriveAuthorKind({ viaApiKey: false, claimsAgent: true }), 'human');
  assert.equal(deriveAuthorKind({ viaApiKey: false, claimsAgent: false }), 'human');
});

test('an API-key caller must actually claim agent to get it', () => {
  // Not "API key ⇒ agent": iOS Shortcuts capture with an API key and that's a person.
  assert.equal(deriveAuthorKind({ viaApiKey: true, claimsAgent: false }), 'human');
  assert.equal(deriveAuthorKind({ viaApiKey: true, claimsAgent: true }), 'agent');
});

test('legacy source stays in lockstep with the derived kind', () => {
  // The web task panel still branches on `source`, so the two must never disagree about
  // the same comment.
  assert.equal(sourceForAuthorKind('agent'), 'claude');
  assert.equal(sourceForAuthorKind('human'), 'user');
});

test('every combination resolves to exactly one kind', () => {
  // Cheap exhaustiveness guard: only the both-true corner is 'agent'.
  const agentCases = [true, false].flatMap((viaApiKey) =>
    [true, false]
      .map((claimsAgent) => ({ viaApiKey, claimsAgent }))
      .filter((i) => deriveAuthorKind(i) === 'agent'),
  );
  assert.deepEqual(agentCases, [{ viaApiKey: true, claimsAgent: true }]);
});

test('provider metadata cannot turn a human or Clerk comment into an agent comment', () => {
  for (const provider of ['claude', 'codex'] as const) {
    const clerkKind = deriveAuthorKind({ viaApiKey: false, claimsAgent: true });
    assert.equal(providerForAuthorKind(clerkKind, provider), null);
    assert.equal(providerForAuthorKind('human', provider), null);
    assert.equal(providerForAuthorKind('agent', provider), provider);
  }
  assert.equal(providerForAuthorKind('agent', undefined), null);
});

test('Clerk and human callers cannot attach model or host claims', () => {
  const kind = deriveAuthorKind({ viaApiKey: false, claimsAgent: true });
  assert.deepEqual(agentDetailsForAuthorKind(kind, {
    agentProvider: 'codex', agentModel: 'Example model', agentClient: 'Conductor',
  }), { agentProvider: null, agentModel: null, agentClient: null });
});
