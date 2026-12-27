import assert from 'node:assert/strict';
import test from 'node:test';
import { archiveKey, archiveUrl, parseKey } from './plan.mjs';

test('archive addresses are fixed per version and platform', () => {
  assert.equal(archiveUrl('0.20.0', 'darwin-arm64'),
    'https://downloads.lucidity.build/computer-releases/0.20.0/lucidity-0.20.0-darwin-arm64.tgz');
  assert.deepEqual(parseKey(archiveKey('0.20.0', 'win32-x64')), { version: '0.20.0', platform: 'win32-x64' });
  assert.throws(() => archiveUrl('0.20', 'darwin-arm64'), /Not a release archive/);
  assert.throws(() => archiveUrl('0.20.0', 'darwin/../x'), /Not a release archive/);
});

test('other objects in the bucket are not read as archives', () => {
  for (const key of ['computer-releases/0.20.0/lucidity-0.21.0-darwin-x64.tgz', 'computer-releases/catalogs/internal.json',
    'computer-releases/0.20.0/lucidity-0.20.0-source.tgz', 'notes.txt'])
    assert.equal(parseKey(key), null, key);
});
