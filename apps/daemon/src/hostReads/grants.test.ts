import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SAME_HOST_OFFLINE_READ_MS } from '@lucidity/shared';
import { OFFLINE_READ_LEASE_MS, OfflineReadDenied } from '../scopedReads.js';
import { HostReadGrants, type HostReadEnrollment } from './grants.js';

const macOnly = { skip: process.platform !== 'darwin' };
const initial: HostReadEnrollment = {
  peer: { accountId: 'alice', deviceId: 'desktop', computerId: 'mini', protocol: 9 },
  binding: 'verified-pairing-and-release', validUntil: 1_000 + 2 * SAME_HOST_OFFLINE_READ_MS,
};

async function fixture(t: TestContext) {
  const root = await mkdtemp('/private/tmp/lucidity-grants.');
  t.after(() => rm(root, { recursive: true, force: true }));
  let now = 1_000;
  let authority: HostReadEnrollment | undefined = structuredClone(initial);
  const open = () => HostReadGrants.open({ root, now: () => now, currentBinding: peer => {
    if (authority && peer.accountId === authority.peer.accountId && peer.deviceId === authority.peer.deviceId &&
      peer.computerId === authority.peer.computerId && peer.protocol === authority.peer.protocol) return authority.binding;
  } });
  return { open, time: (value: number) => { now = value; },
    setAuthority: (value: typeof authority) => { authority = value; } };
}

test('host grants persist scope and expiry across reopen, with only a digest on disk', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  const scope = { history: { repoId: 'fixture/repo', revision: 'r1' } };
  const { token, expiresAt } = await store.issue(initial, scope);
  assert.equal(expiresAt, 1_000 + SAME_HOST_OFFLINE_READ_MS);
  assert.equal(SAME_HOST_OFFLINE_READ_MS, 24 * 60 * 60_000);
  assert.equal(OFFLINE_READ_LEASE_MS, 5 * 60_000, 'the paired LAN limit is unchanged');
  assert.ok(!(await readFile(join(store.directory, 'grant.json'), 'utf8')).includes(token));
  const reopened = await f.open();
  assert.deepEqual(reopened.session(token)?.lease.history, scope.history);
  assert.equal(reopened.session(token)?.lease.settings, undefined);
  assert.equal(reopened.session('9'.repeat(64)), undefined);
  f.time(expiresAt);
  assert.equal(reopened.session(token), undefined);
  f.time(999);
  assert.equal(reopened.session(token), undefined);
});

test('known pairing, account, device, protocol and compatibility changes deny a saved grant', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  const { token } = await store.issue(initial, { settings: true });
  const scenarios = [
    { ...initial, peer: { ...initial.peer, accountId: 'bob' } },
    { ...initial, peer: { ...initial.peer, deviceId: 'replacement' } },
    { ...initial, peer: { ...initial.peer, computerId: 'replacement' } },
    { ...initial, peer: { ...initial.peer, protocol: 8 } },
    { ...initial, binding: 'new-pairing-or-release' },
    undefined,
  ];
  for (const authority of scenarios) {
    f.setAuthority(authority);
    assert.equal(store.session(token), undefined);
    assert.equal((await f.open()).session(token), undefined);
    await assert.rejects(store.issue(initial, { settings: true }), OfflineReadDenied);
  }
});

test('renewal and explicit revocation durably invalidate the preceding bearer', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  const first = await store.issue(initial, { settings: true });
  const second = await store.issue({ ...initial, validUntil: 1_500 }, { settings: true });
  assert.equal(second.expiresAt, 1_500);
  assert.equal((await f.open()).session(first.token), undefined);
  assert.ok(store.session(second.token));
  await store.revoke();
  assert.equal(store.session(second.token), undefined);
  assert.equal((await f.open()).session(second.token), undefined);
});

test('a grant saved in the earlier shape is dropped at startup rather than failing it', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  const { token } = await store.issue(initial, { settings: true });
  const path = join(store.directory, 'grant.json');
  await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, 'utf8')), version: 1 }), { mode: 0o600 });
  assert.equal((await f.open()).session(token), undefined);
  await assert.rejects(readFile(path), { code: 'ENOENT' });
});

test('an exposed grant file fails closed at startup', macOnly, async t => {
  const f = await fixture(t);
  const store = await f.open();
  await store.issue(initial, { settings: true });
  await chmod(join(store.directory, 'grant.json'), 0o644);
  await assert.rejects(f.open(), /restricted to its owner/);
});
