import assert from 'node:assert/strict';
import test from 'node:test';
import { offlineLanSelection, stampLanEnrollment } from './pairedLanOfflineEnrollment';

const leaseId = '01900000-0000-4000-8000-000000000001';
const pair = { peer: { accountId: 'a', deviceId: 'd', computerId: 'c', protocol: 1 },
  generation: 'a'.repeat(64), deviceRecord: '01900000-0000-4000-8000-000000000002',
  clientRelease: 'client', daemonRelease: 'daemon' };
const lease = { id: leaseId, issuedAt: 1000, expiresAt: 2000, read: { settings: true } };
const certificate = 'Y2VydA==';
const active = { handle: 'key', enrollment: { pair, lease, endpoint: { hostname: 'fixture.local', port: 3000 },
  client: certificate, anchor: certificate, server: certificate } };
const checkpoint = stampLanEnrollment(leaseId, { boot: 'boot1', elapsed: 500 }, 1100);
const store = JSON.stringify({ version: 1, active, revoked: [], mobileClock: checkpoint });

test('relaunch preserves the deadline despite setting the clock backwards', () => {
  let sample = { boot: 'boot1', elapsed: 800 };
  let wall = 1400;
  const restore = () => offlineLanSelection(store, () => sample, () => wall);
  const selection = restore();
  assert.equal(selection?.enrollment.lease.expiresAt, 2000);
  sample.elapsed = 1400;
  wall = 1200;
  assert.equal(selection?.current(), false);
  assert.equal(restore(), undefined);
  sample = { boot: 'rebooted', elapsed: 800 };
  assert.equal(restore(), undefined);
});

test('refuses a missing checkpoint, unavailable boot identity or revoked pairing', () => {
  const sample = () => ({ boot: 'boot1', elapsed: 800 });
  const now = () => 1400;
  assert.equal(offlineLanSelection(JSON.stringify({ version: 1, active, revoked: [] }), sample, now), undefined);
  assert.equal(offlineLanSelection(store, () => null, now), undefined);
  const revoked = JSON.stringify({ version: 1, active, mobileClock: checkpoint,
    revoked: [pair.generation + ':' + pair.deviceRecord] });
  assert.equal(offlineLanSelection(revoked, sample, now), undefined);
});

test('observing the wall deadline retires the record even if the clock is later corrected', () => {
  const retired: [string, string][] = [];
  let wall = 1400;
  const selection = offlineLanSelection(store, () => ({ boot: 'boot1', elapsed: 800 }), () => wall,
    (account, handle) => retired.push([account, handle]));
  wall = 2000;
  assert.equal(selection?.current(), false);
  wall = 1400;
  assert.equal(selection?.current(), false);
  assert.deepEqual(retired, [['a', 'key']]);
});

test('restores a lease installed while this phone was a little behind the server', () => {
  const late = { ...active, enrollment: { ...active.enrollment, lease: { ...lease, issuedAt: 100_000, expiresAt: 200_000 } } };
  const restore = (installedAt: number) => offlineLanSelection(JSON.stringify({ version: 1, active: late, revoked: [],
    mobileClock: stampLanEnrollment(leaseId, { boot: 'boot1', elapsed: 500 }, installedAt) }),
  () => ({ boot: 'boot1', elapsed: 800 }), () => installedAt + 300);
  assert.equal(restore(40_000)?.handle, 'key');
  assert.equal(restore(39_999), undefined);
});
