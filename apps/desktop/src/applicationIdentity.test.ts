import test from 'node:test';
import assert from 'node:assert/strict';
import { applicationIdentity } from './applicationIdentity.js';

test('beta renaming retains the tester profile without adopting the stable profile', () => {
  for (const name of ['Lucidity Code Tester', 'Lucidity . Beta']) {
    assert.deepEqual(applicationIdentity(true, name), { name: 'Lucidity . Beta', profile: 'Lucidity Code Tester' });
  }
  assert.deepEqual(applicationIdentity(true, 'Lucidity Code'), { name: 'Lucidity Code', profile: 'Lucidity Code' });
  assert.equal(applicationIdentity(false, 'Lucidity . Beta').profile, 'Lucidity Code');
});
