import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadDeviceProfile, saveDeviceProfile, macModelName } from './deviceProfile.js';

test('model names use the hardware model rather than a personal hostname', () => {
  assert.equal(macModelName(JSON.stringify({ SPHardwareDataType: [{ machine_name: 'MacBook Pro', local_host_name: 'Private' }] })), 'MacBook Pro');
  assert.equal(macModelName('invalid'), undefined);
});

test('custom device names survive relaunch and invalid names do not overwrite them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'device-profile-'));
  try {
    await saveDeviceProfile(dir, { name: ' Work Mac ', kind: 'desktop' });
    await assert.rejects(saveDeviceProfile(dir, { name: '', kind: 'desktop' }));
    assert.deepEqual(await loadDeviceProfile(dir), { name: 'Work Mac', kind: 'desktop' });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
