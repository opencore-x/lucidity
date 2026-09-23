import assert from 'node:assert/strict';
import test from 'node:test';
import type { Comment } from '@lucidity/shared';
import { commentAgent, commentAuthorLabel } from './commentAttribution';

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
    assert.deepEqual(commentAgent(row), { provider: null, name: 'Lucid' });
    assert.equal(commentAuthorLabel(row, 'Unknown author'), '@alex · via Lucid');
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
    'Alex · via Lucid',
  );
});
