import assert from 'node:assert/strict';
import test from 'node:test';
import { HOSTED_API_URL } from '@lucidity/shared';
import type { HostReadRegistration } from './hostReadEnrollment.js';
import { DesktopHostWrites } from './hostWrites.js';
import type { ConnectionView } from './protocol.js';

const target = { repoId: 'fixture/repo', workerId: '01900000-0000-7000-8000-000000000001' };
const registration: HostReadRegistration = {
  credential: 'fixture-session', deviceId: 'fixture-desktop', installationProof: 'a'.repeat(64),
  link: { id: 'fixture-mac', proof: 'b'.repeat(64) },
};

for (const change of ['takeover', 'tenure', 'new sign-in', 'new pairing', 'offline'] as const) {
  test(`a pending write offer sees ${change} before the response is saved`, async () => {
    const presence = {
      daemonConnected: true, readOnly: false, controllerId: 'desktop-group', deviceId: 'desktop-group', controlRevision: 1,
      computer: { id: registration.link.id, pairedAt: 'original-pairing' },
      runtime: { protocol: 1, appVersion: 'fixture', managedUpdates: 1 },
    };
    const view = {
      auth: 'signed-in', connected: true, account: { id: 'fixture-account' }, device: { id: registration.deviceId },
      presence, localComputerId: registration.link.id,
    } as unknown as ConnectionView;
    let credential = registration.credential;
    let link = registration.link;
    let saved = 0;
    let reply!: (value: Response) => void;
    let sent!: () => void;
    const requested = new Promise<void>(resolve => { sent = resolve; });
    const response = new Promise<Response>(resolve => { reply = resolve; });
    const writes = new DesktopHostWrites({
      apiUrl: HOSTED_API_URL, release: 'fixture', directory: '/unused-write-fixture',
      current: () => ({ view, credential }),
      localLink: async () => link,
      fetch: () => { sent(); return response; },
      kept: { load: async () => undefined, save: async () => { saved++; }, clear: async () => {} },
    });
    writes.bind(() => [target]);
    try {
      const pending = writes.update(registration);
      await requested;
      assert.equal(writes.covers(target), false);
      if (change === 'takeover') presence.controllerId = 'phone-group';
      if (change === 'tenure') presence.controlRevision++;
      if (change === 'new sign-in') credential = 'replacement-session';
      if (change === 'new pairing') link = { ...link, proof: 'c'.repeat(64) };
      if (change === 'offline') { view.connected = false; view.presence = null; }
      // The pairing can change locally without a relay update.
      if (change !== 'new pairing') void writes.update(registration);
      reply(new Response(null, { status: 202 }));
      await pending;
      assert.equal(writes.covers(target), change === 'offline');
      assert.equal(saved, change === 'offline' ? 1 : 0);
    } finally {
      await writes.close();
    }
  });
}
