import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { DesktopConnection } from '../../apps/desktop/src/connection.js';
import { ComputerSettingsService } from '../../apps/desktop/src/computerSettings.js';
import { readCodeSnapshot } from '../../apps/desktop/src/offlineCode.js';
import { account, devices, repoId } from './fixture.js';
import { attempted } from './no-network.mjs';

test('baseline uses the saved profile, attempts hosted endpoints, and has no current settings or history', async () => {
  const apiUrl = 'https://offline.invalid';
  const directory = await mkdtemp(join(process.env.LUCIDITY_OFFLINE_FIXTURE_ROOT!, 'desktop-'));
  await writeFile(join(directory, 'desktop-device-id'), devices.host);
  // Seed the device profile to measure cached sign-in independently of hardware discovery.
  await writeFile(join(directory, 'device-profile.json'), JSON.stringify({ name: 'Synthetic desktop', kind: 'desktop' }));
  await writeFile(join(directory, 'desktop-account.enc'), JSON.stringify({
    apiUrl, id: randomUUID(), code: 'A'.repeat(24), expiresAt: new Date(0).toISOString(),
    secret: 'a'.repeat(64), key: 'luc_pc_' + 'b'.repeat(64), account,
  }), { mode: 0o600 });
  const desktop = new DesktopConnection({
    directory, apiUrl, webUrl: apiUrl, name: 'Synthetic desktop',
    encryption: { available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async value => value.toString('utf8') },
    openBrowser: async () => assert.fail('Opening a browser would require WAN'), emit: () => {},
  });
  const blockedFetch = globalThis.fetch;
  let releaseProfile!: () => void, finishProfile!: () => void;
  const held = new Promise<void>(done => { releaseProfile = done; });
  const profileFinished = new Promise<void>(done => { finishProfile = done; });
  let profilePending = false;
  globalThis.fetch = async (input, options) => {
    if (new URL(String(input)).pathname !== '/api/users/me') return blockedFetch(input, options);
    profilePending = true;
    try { await held; return await blockedFetch(input, options); }
    finally { finishProfile(); }
  };
  const deadline = new AbortController();
  const startup = desktop.start();
  try {
    const localStartup = await Promise.race([startup.then(() => true), sleep(1_000, false, { signal: deadline.signal })]);
    deadline.abort();
    assert.equal(localStartup, true, 'cached profile startup must finish while the hosted refresh is held');
    assert.equal(profilePending, true);
    assert.equal(desktop.view.auth, 'signed-in');
    assert.equal(desktop.view.connected, false);
    await assert.rejects(new ComputerSettingsService(desktop).call('computerSettings'), /offline/);
    await assert.rejects(desktop.client!.request({ id: '01900000-0000-7000-8000-000000000099', kind: 'workspaces',
      command: { action: 'history', checkout: true, repoId } }), /unavailable/);
    assert.equal(readCodeSnapshot('empty-fixture-cache', { getItem: () => null }), undefined);
    releaseProfile();
    await profileFinished;
    for (let i = 0; i < 100 && !attempted.has('fetch /api/devices/current'); i++) await sleep(5);
    assert.ok(attempted.has('socket') && attempted.has('fetch /api/users/me') && attempted.has('fetch /api/devices/current'));
    console.log('baseline blocked outbound attempts', Object.fromEntries(attempted));
  } finally {
    deadline.abort();
    desktop.close();
    releaseProfile();
    await startup.catch(() => {});
    if (profilePending) await profileFinished;
    globalThis.fetch = blockedFetch;
  }
});
