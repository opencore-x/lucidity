import test from 'node:test';
import assert from 'node:assert/strict';
import { computerUpdateNotice } from './computer-update-notice';
import { EMPTY_UPDATE_SNAPSHOT, type ComputerUpdateSnapshot } from './computer-update-client';
import type { DaemonUpdateStatus } from '@lucidity/shared';

function snapshot(phase: DaemonUpdateStatus['phase']): ComputerUpdateSnapshot {
  const status = { protocol: 1 as const, installedVersion: '0.9.5', phase, required: false };
  return { connection: 'online', lastStatus: status,
    remote: { type: 'update_state', protocol: 1, connected: true, computerId: 'computer', status, device: null } };
}
test('healthy and routine checks stay quiet; actual update phases use the existing progress banner', () => {
  assert.equal(computerUpdateNotice(EMPTY_UPDATE_SNAPSHOT, null), null);
  assert.equal(computerUpdateNotice(snapshot('current'), 'Mac mini'), null);
  assert.equal(computerUpdateNotice(snapshot('checking'), 'Mac mini'), null);
  for (const phase of ['downloading', 'waiting_for_work', 'restarting', 'verifying'] as const)
    assert.equal(computerUpdateNotice(snapshot(phase), 'Mac mini')?.busy, true);
  assert.match(computerUpdateNotice(snapshot('restarting'), 'Mac mini')!.label, /Mac mini/);
  assert.equal(computerUpdateNotice(snapshot('blocked'), 'Mac mini')?.busy, false);
  assert.equal(computerUpdateNotice(snapshot('rolled_back'), 'Mac mini')?.busy, false);
  const backgroundFailure = snapshot('blocked');
  backgroundFailure.remote!.status!.problem = 'network';
  assert.equal(computerUpdateNotice(backgroundFailure, 'Mac mini'), null);
  backgroundFailure.remote!.status!.required = true;
  assert.match(computerUpdateNotice(backgroundFailure, 'Mac mini')!.label, /Retrying/);
});
test('a lost progress connection never claims an update finished, and retired devices get their own message', () => {
  const value = snapshot('restarting'); value.connection = 'offline';
  assert.match(computerUpdateNotice(value, 'Mac mini')!.label, /Reconnecting/);
  value.connection = 'online'; value.remote!.connected = false; value.remote!.status = null;
  assert.match(computerUpdateNotice(value, 'Mac mini')!.label, /Reconnecting/);
  value.remote!.connected = true;
  value.remote!.device = { deviceId: 'ipad', releaseId: 'old', state: 'update_app', protocol: null };
  assert.match(computerUpdateNotice(value, 'Mac mini')!.label, /Update Lucidity on this device/);
});
