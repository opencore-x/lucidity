import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rememberFact, forgetFacts } from './memory.js';

test('rememberFact: adds a new fact and reports the change', () => {
  const r = rememberFact(['likes tea'], 'uses lucidity.my');
  assert.deepEqual(r.facts, ['likes tea', 'uses lucidity.my']);
  assert.equal(r.changed, true);
});

test('rememberFact: dedupes case-insensitively (no change)', () => {
  const r = rememberFact(['Uses lucidity.my'], 'uses LUCIDITY.MY');
  assert.equal(r.changed, false);
  assert.equal(r.facts.length, 1);
});

test('rememberFact: ignores an empty fact', () => {
  const r = rememberFact(['a'], '   ');
  assert.equal(r.changed, false);
  assert.deepEqual(r.facts, ['a']);
});

test('forgetFacts: removes every case-insensitive substring match (the stale-fact fix)', () => {
  const r = forgetFacts(
    ['api host is api.lucidity.today', 'host is api.lucidity.my', 'likes tea'],
    'lucidity.today',
  );
  assert.equal(r.removed, 1);
  assert.deepEqual(r.facts, ['host is api.lucidity.my', 'likes tea']);
});

test('forgetFacts: no match leaves memory unchanged', () => {
  const r = forgetFacts(['a', 'b'], 'zzz');
  assert.equal(r.removed, 0);
  assert.deepEqual(r.facts, ['a', 'b']);
});
