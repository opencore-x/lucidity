import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { sameHostReadDirectory } from './sameHostReads.js';

test('same-computer reads are off unless explicitly enabled on macOS', () => {
  const home = '/Users/synthetic';
  assert.equal(sameHostReadDirectory({}, 'darwin', home), undefined);
  for (const value of ['', '0', 'true', 'yes', ' 1'])
    assert.equal(sameHostReadDirectory({ LUCIDITY_DESKTOP_HOST_READS: value }, 'darwin', home), undefined);
  assert.equal(sameHostReadDirectory({ LUCIDITY_DAEMON_HOST_READS: '1' }, 'darwin', home), undefined);
  for (const platform of ['linux', 'win32'] as const)
    assert.equal(sameHostReadDirectory({ LUCIDITY_DESKTOP_HOST_READS: '1' }, platform, home), undefined);
  assert.equal(sameHostReadDirectory({ LUCIDITY_DESKTOP_HOST_READS: '1' }, 'darwin', home), join(home, '.lucidity', 'offline-reads'));
});
