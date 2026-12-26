import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanup } from './cleanup.mjs';
import { archiveKey, archiveUrl, keptVersions } from './plan.mjs';
import { retire } from './retire.mjs';

const old = 'https://api.lucidity.build/computer-releases';
const daemon = (version, hosted = true) => ({ artifact: { version, runtimeArchives: { 'darwin-arm64': {
  archiveUrl: hosted ? archiveUrl(version, 'darwin-arm64') : `${old}/${version}/x.tgz` } } } });
const desktop = (version, recommendedDaemon, platform = 'macos') =>
  ({ id: `${platform}-${version}`, platform, appVersion: version, recommendedDaemon, supported: true });
const catalog = () => ({ sequence: 20,
  daemons: [daemon('0.18.0', false), daemon('0.20.0'), daemon('0.21.0'), daemon('0.22.0'), daemon('0.23.0'), daemon('0.24.0')],
  clients: [desktop('0.6.0', '0.18.0'), desktop('0.8.0', '0.20.0'), desktop('0.9.0', '0.21.0'), desktop('0.8.0', '0.20.0', 'windows')] });
const object = (version, bytes = 1e9) => ({ key: archiveKey(version, 'darwin-arm64'), bytes });

function bucket(objects) {
  const removed = [];
  return { removed, list: async () => objects, remove: async key => removed.push(key) };
}

test('the four newest versions stay, compared as numbers', () => {
  assert.deepEqual(keptVersions([daemon('0.9.0'), daemon('0.10.0'), daemon('0.17.1'), daemon('0.17.0'), daemon('0.2.0')]),
    ['0.9.0', '0.10.0', '0.17.0', '0.17.1']);
});

test('retiring covers only entries whose hosted agent is about to go', () => {
  const input = catalog(), result = retire(input);
  assert.deepEqual(result.retiring.map(client => client.id), ['macos-0.8.0', 'windows-0.8.0']);
  assert.deepEqual(result.catalog.clients.map(client => client.supported), [true, false, true, false]);
  assert(input.clients.every(client => client.supported), 'the input is not changed');
});

test('an archive a supported entry still recommends is never deleted', async () => {
  const client = bucket([object('0.20.0'), object('0.21.0')]);
  const result = await cleanup({ catalog: catalog(), client, apply: true, log: () => {} });
  assert.deepEqual(client.removed, []);
  assert.deepEqual(result.blocked.map(item => item.clients), [['macos-0.8.0', 'windows-0.8.0']]);
});

test('after retiring, the dry run lists what would go and only --delete removes it', async () => {
  const objects = [object('0.20.0'), object('0.21.0'), object('0.24.0'), object('0.25.0'), { key: 'notes.txt', bytes: 5 }];
  const live = retire(catalog()).catalog, client = bucket(objects), lines = [];
  await cleanup({ catalog: live, client, apply: false, log: line => lines.push(line) });
  assert.deepEqual(client.removed, []);
  assert(lines.includes(`would delete ${archiveKey('0.20.0', 'darwin-arm64')} (1.00 GB)`));
  const result = await cleanup({ catalog: live, client, apply: true, log: () => {} });
  // 0.21.0 is still recommended by a supported 0.9.0; 0.25.0 is not in the live catalog yet.
  assert.deepEqual(client.removed, [archiveKey('0.20.0', 'darwin-arm64')]);
  assert.deepEqual(result.unknown.map(item => item.key), [archiveKey('0.25.0', 'darwin-arm64'), 'notes.txt']);
  assert.equal(result.bytesAfter, 3e9 + 5);
});
