import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { HostReadEvidenceSchema, SAME_HOST_OFFLINE_WRITE_MS, type HostWriteEvidence } from '@lucidity/shared';
import { HostWriteGrants } from './grants.js';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const token = '5'.repeat(64);
const local = { host: '1'.repeat(64), computerId: 'computer', version: '0.18.0', protocol: 1, hostProof: '2'.repeat(64) };
const read = {
  id: '10000000-0000-4000-8000-000000000001', issuedAt: 1_000, expiresAt: 2_000,
  accountId: '20000000-0000-4000-8000-000000000002', deviceId: 'desktop-installation', ...local,
  desktop: '3'.repeat(64), desktopProof: '4'.repeat(64), pairedAt: new Date(0).toISOString(),
  release: 'release', tokenDigest: hash(token),
};
const write: HostWriteEvidence = {
  ...read, scope: 'code:write', controllerDeviceId: '30000000-0000-4000-8000-000000000003',
  worktrees: [{ repoId: 'fixture/repo', workerId: '01900000-0000-7000-8000-000000000001' }],
};

function fixture() {
  let now = 1_000;
  let holder: { accountId: string; deviceId: string; generation: string } | undefined =
    { accountId: write.accountId, deviceId: write.controllerDeviceId, generation: 'first' };
  const grants = new HostWriteGrants({ local: () => local, holder: () => holder, now: () => now });
  return {
    grants,
    accept: (evidence: unknown = write) => grants.acceptRelay(evidence, undefined, grants.revision, () => true),
    time: (value: number) => { now = value; },
    hold: (value: typeof holder) => { holder = value; },
  };
}

test('read evidence never becomes a write grant, and write evidence is not read evidence', async () => {
  const f = fixture();
  assert.equal(await f.accept(read), false);
  assert.equal(await f.accept({ ...read, scope: 'code:write' }), false, 'a scope name alone names no worktree or controller');
  assert.equal(f.grants.find(token), undefined);
  assert.equal(HostReadEvidenceSchema.safeParse(write).success, false);
});

test('a write grant needs its Desktop to hold control, lasts 24 hours and is not revived', async () => {
  const f = fixture();
  f.hold({ accountId: write.accountId, deviceId: 'phone', generation: 'first' });
  assert.equal(await f.accept(), false);
  f.hold(undefined);
  assert.equal(await f.accept(), false);
  f.hold({ accountId: write.accountId, deviceId: write.controllerDeviceId, generation: 'first' });
  assert.equal(await f.accept(), true);
  assert.equal(SAME_HOST_OFFLINE_WRITE_MS, 24 * 60 * 60_000);
  assert.equal(f.grants.find(token)?.grantExpiresAt, write.issuedAt + SAME_HOST_OFFLINE_WRITE_MS);
  assert.equal(f.grants.find('6'.repeat(64)), undefined);

  f.grants.end(token);
  assert.equal(await f.accept(), false, 'the relay repeats a live offer, which must not restore an ended grant');

  const next = { ...write, id: '10000000-0000-4000-8000-000000000004' };
  assert.equal(await f.accept(next), true);
  f.time(write.issuedAt + SAME_HOST_OFFLINE_WRITE_MS);
  assert.equal(f.grants.find(token), undefined);
});
