import test from 'node:test';
import assert from 'node:assert/strict';
import { applicationIdentity } from './applicationIdentity.js';

test('beta renaming retains the tester profile without adopting the stable profile', () => {
  for (const name of ['Lucidity Code Tester', 'Lucidity . Beta']) {
    assert.deepEqual(applicationIdentity(true, name), { name: 'Lucidity', profile: 'Lucidity Code Tester' });
  }
  assert.deepEqual(applicationIdentity(true, 'Lucidity Code'), { name: 'Lucidity', profile: 'Lucidity Code' });
  assert.equal(applicationIdentity(false, 'Lucidity . Beta').profile, 'Lucidity Code');
});

test('identical display names preserve separate installed profiles through package identity', () => {
  assert.deepEqual(applicationIdentity(true, 'Lucidity', 'lucidity-code-tester'), { name: 'Lucidity', profile: 'Lucidity Code Tester' });
  assert.deepEqual(applicationIdentity(true, 'Lucidity', 'lucidity-code'), { name: 'Lucidity', profile: 'Lucidity Code' });
  assert.equal(applicationIdentity(false, 'Lucidity', 'lucidity-code-tester').profile, 'Lucidity Code');
});
