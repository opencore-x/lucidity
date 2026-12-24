import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { DEVICE_INSTALLATION_PROOF_HEADER, DEVICE_LOCAL_COMPUTER_PROOF_HEADER, HOST_READ_CONTROL_MS, HostReadEvidenceSchema } from '@lucidity/shared';
import { createHostReadControl } from './hostReadControl.js';

test('host enrollment requires both authenticated sides and rechecks the provisioned binding', async () => {
  const accountId = '10000000-0000-4000-8000-000000000001';
  const principal = '1'.repeat(64);
  const installation = 'b'.repeat(64), local = 'c'.repeat(64);
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  let enabled = false, valid = true, ready = true, now = 100;
  const binding = { accountId, desktop: '2'.repeat(64), desktopProof: hash(installation),
    host: principal, hostProof: hash(local), deviceId: 'desktop', computerId: 'computer',
    pairedAt: new Date(0).toISOString(), version: '0.18.0', protocol: 5 };
  const app = createHostReadControl({
    enabled: () => enabled,
    desktop: async (c, release) => c.req.header('authorization') === 'fixture-desktop' && release === 'published'
      ? ready ? binding : null : undefined,
    host: async c => c.req.header('authorization') === 'fixture-host' ? { accountId, principal } : undefined,
    current: async evidence => ready ? valid && evidence.protocol === binding.protocol : null,
    now: () => now,
  });
  const submit = (proof?: string, extra = {}) => app.request('/', { method: 'POST',
    headers: { authorization: 'fixture-desktop', 'content-type': 'application/json',
      [DEVICE_INSTALLATION_PROOF_HEADER]: installation, ...(proof ? { [DEVICE_LOCAL_COMPUTER_PROOF_HEADER]: proof } : {}) },
    body: JSON.stringify({ release: 'published', tokenDigest: 'a'.repeat(64), ...extra }) });
  const poll = (authorization = 'fixture-host') => app.request('/', { headers: { authorization } });
  assert.equal((await submit(local)).status, 404);
  enabled = true;
  assert.equal((await submit()).status, 403);
  assert.equal((await submit('0'.repeat(64))).status, 403);
  assert.equal((await submit(local, { computerId: 'claim' })).status, 400);
  assert.equal((await poll()).status, 503, 'an offer from before a restart may still be live');
  assert.equal((await poll('fixture-desktop')).status, 403);
  now += HOST_READ_CONTROL_MS;
  assert.equal((await poll()).status, 204);
  assert.equal((await submit(local)).status, 202);
  assert.equal((await poll('fixture-desktop')).status, 403);
  const response = await poll();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const evidence = HostReadEvidenceSchema.parse(await response.json());
  assert.equal(evidence.deviceId, 'desktop');
  assert.equal(evidence.computerId, 'computer');
  assert.equal(evidence.expiresAt, 100 + 2 * HOST_READ_CONTROL_MS);
  now++;
  assert.deepEqual(await (await poll()).json(), evidence);
  valid = false;
  assert.equal((await poll()).status, 204);
  valid = true;
  assert.equal((await poll()).status, 204);
  assert.equal((await submit(local)).status, 202);
  now += HOST_READ_CONTROL_MS;
  assert.equal((await poll()).status, 204);

  // Not ready yet: nothing is refused and the offer stays for its own lifetime.
  assert.equal((await submit(local)).status, 202);
  ready = false;
  assert.equal((await poll()).status, 503);
  assert.equal((await submit(local)).status, 503);
  ready = true;
  assert.equal((await poll()).status, 200);
});
