import test from 'node:test';
import assert from 'node:assert/strict';
import { ComputerAlerts, type ComputerWarning } from './computerAlerts.js';

test('a low disk report reaches the phone once, only for the reporting computer and while fresh', async () => {
  let now = 1_000_000;
  const delivered: ComputerWarning[] = [];
  const alerts = new ComputerAlerts(async warning => void delivered.push(warning), () => now);
  const computer = { id: 'mac', name: 'Mac mini' };
  const frame = (patch = {}) => ({ type: 'computer_alert', alert: 'disk_low', computerId: 'mac', freeBytes: 1024, checkedAt: now, ...patch });
  await alerts.receive('owner', computer, frame({ computerId: 'other' }));
  await alerts.receive('owner', computer, frame({ checkedAt: now - 600_000 }));
  await alerts.receive('owner', computer, frame());
  await alerts.receive('owner', computer, frame());
  assert.deepEqual(delivered, [{ accountId: 'owner', computerId: 'mac', computerName: 'Mac mini', freeBytes: 1024, alert: 'disk_low' }]);
  await alerts.receive('owner', computer, frame({ alert: 'disk_full' }));
  now += 60 * 60_000;
  await alerts.receive('owner', computer, frame());
  assert.deepEqual(delivered.map(warning => warning.alert), ['disk_low', 'disk_full', 'disk_low']);
});
