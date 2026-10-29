import assert from 'node:assert/strict';
import test from 'node:test';
import type { Comment } from '@lucidity/shared';
import { commentAgent, commentAuthorLabel, commentAuthorName, commentAttributionDetails, commentLucidRequester } from './commentAttribution';

const comment = {
  authorKind: 'agent',
  authorHandle: 'alex',
  source: 'claude',
} as Comment;

test('known agents have distinct marks and keep the person in the attribution', () => {
  for (const [provider, name] of [
    ['claude', 'Claude'],
    ['codex', 'Codex'],
  ] as const) {
    const row = { ...comment, agentProvider: provider };
    assert.deepEqual(commentAgent(row), { provider, name });
    assert.equal(commentAuthorLabel(row, 'Unknown author'), `@alex · via ${name}`);
  }
});

test('legacy and unknown providers use neutral AI attribution, never a guessed Claude logo', () => {
  for (const provider of [undefined, null, 'future-provider']) {
    const row = { ...comment, agentProvider: provider } as Comment;
    assert.deepEqual(commentAgent(row), { provider: null, name: 'AI' });
    assert.equal(commentAuthorLabel(row, 'Unknown author'), '@alex · via AI');
  }
});

test('human authors never display an AI mark and missing handles fall back to names', () => {
  assert.equal(
    commentAgent({ ...comment, authorKind: 'human', agentProvider: 'codex' }),
    null,
  );
  assert.equal(
    commentAuthorLabel({ ...comment, authorKind: 'human' }, 'Unknown author'),
    '@alex',
  );
  assert.equal(
    commentAuthorLabel(
      { ...comment, authorHandle: null, authorName: 'Alex' },
      'Unknown author',
    ),
    'Alex · via AI',
  );
});

test('model and host are displayed independently without guessing a logo', () => {
  const row = { ...comment, agentModel: 'GPT-6 Astra', agentClient: 'Conductor' };
  assert.equal(commentAuthorLabel(row, 'Unknown'), '@alex · via GPT-6 Astra (Conductor)');
  assert.equal(commentAgent(row)?.provider, null);
  assert.equal(commentAuthorName(row, 'Unknown'), '@alex');
  assert.deepEqual(commentAttributionDetails(row), ['@alex', 'Via AI', 'Model: GPT-6 Astra', 'Client: Conductor']);
  assert.deepEqual(commentAttributionDetails({ ...row, agentProvider: 'codex', authorName: 'Alex Morgan' }),
    ['Alex Morgan (@alex)', 'Via Codex', 'Model: GPT-6 Astra', 'Client: Conductor']);
  assert.deepEqual(commentAttributionDetails({ ...row, authorKind: 'human' }), ['@alex']);
  assert.equal(commentAgent({ ...row, agentProvider: 'codex' })?.provider, 'codex');
  assert.equal(commentAuthorLabel({ ...row, authorKind: 'human' }, 'Unknown'), '@alex');
});

test('a shared Lucid reply keeps its invoking person and a human row cannot impersonate it', () => {
  const row = { ...comment, lucidInvocation: { invokerId: 'alex' } } as Comment;
  assert.equal(commentAuthorLabel(row, 'Unknown'), '@alex · via Lucid');
  assert.equal(commentAgent(row)?.name, 'Lucid');
  assert.equal(commentLucidRequester(row, 'alex'), 'Requested by you');
  assert.equal(commentLucidRequester(row, 'someone-else'), 'Requested by @alex');
  assert.equal(commentLucidRequester({ ...row, authorHandle: null, authorName: 'Alex' }, null), 'Requested by Alex');
  assert.equal(commentAuthorLabel({ ...row, authorKind: 'human' }, 'Unknown'), '@alex');
  assert.equal(commentAgent({ ...row, authorKind: 'human' }), null);
  assert.equal(commentLucidRequester({ ...row, authorKind: 'human' }, 'alex'), null);
  assert.equal(commentLucidRequester(comment, 'alex'), null);
});
