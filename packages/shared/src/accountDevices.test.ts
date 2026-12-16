import assert from 'node:assert/strict';
import test from 'node:test';
import { groupAccountDevices, type AccountDevice } from './accountDevices.js';

const date = '2026-12-16T12:30:00.000Z';
const row = (id: string, fields: Partial<AccountDevice> = {}): AccountDevice => ({
  id, name: 'Mac', installationId: id, kind: 'desktop', role: 'access', connected: false, inControl: false,
  current: false, sharedCredential: false, appVersion: null, createdAt: date, lastSeenAt: date, ...fields,
});

test('the roster groups verified sessions and linked desktop roles but retains ambiguous claimed IDs', () => {
  const host = row('host', { role: 'computer' });
  const app = row('app', { computerGroupId: 'host', current: true, connected: true, customName: true, name: 'Studio Mac' });
  const old = row('old', { installationGroupId: 'app', installationId: 'app' });
  const sameName = row('same-name');
  const copied = row('copied', { installationId: 'app' });
  const groups = groupAccountDevices({ devices: [host, app, old, sameName, copied], newDevices: ['copied'] });
  assert.deepEqual(groups.map(g => g.devices.map(d => d.id)), [['host', 'app', 'old'], ['same-name'], ['copied']]);
  assert.equal(groups[0]?.primary.name, 'Studio Mac');
  assert.equal(groups[0]?.role, 'computer');
  assert.deepEqual(groups.map(g => [g.pending, g.sharedInstallationId]), [[false, true], [false, false], [true, true]]);
});

test('a sign-in set with conflicting computer links stays independently visible', () => {
  const devices = [
    row('host-1', { role: 'computer' }), row('host-2', { role: 'computer' }),
    row('app-1', { installationGroupId: 'app', computerGroupId: 'host-1' }),
    row('app-2', { installationGroupId: 'app', computerGroupId: 'host-2' }),
  ];
  assert.deepEqual(groupAccountDevices({devices, newDevices: []}).map(g => g.devices.map(d => d.id)),
    [['host-1'], ['host-2'], ['app-1', 'app-2']]);
});
