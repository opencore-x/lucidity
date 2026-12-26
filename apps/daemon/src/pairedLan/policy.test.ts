import assert from 'node:assert/strict';
import test from 'node:test';
import { authorizeLanRead, type LanHost } from './policy.js';

const host: LanHost = { accountId: 'account', computerId: 'computer', generation: 'a'.repeat(64),
  protocol: 2, daemonRelease: '1.0.0' };
const pair = { deviceRecord: 'record', generation: host.generation, clientRelease: 'c', daemonRelease: '1.0.0',
  peer: { accountId: 'account', deviceId: 'phone', computerId: 'computer', protocol: 2 } };
const worker = { settings: true as const, history: { repoId: 'repo', revision: '1', workerId: 'worker' } };
const main = { history: { repoId: 'repo', revision: '1' } };

test('allows this account’s paired device for Settings and one conversation', () => {
  assert.ok(authorizeLanRead(host, false, pair, { settings: true }, 1000)! > 1000);
  const id = '019c3705-bee7-7d39-aed8-18bfd0344ae1';
  assert.ok(authorizeLanRead(host, false, pair, { ...worker, history: { ...worker.history, workerId: id } }, 1000));
  assert.ok(authorizeLanRead(host, true, pair, main, 1000));
});

test('refuses another account, computer, pairing or release, and Main unless in-place is allowed', () => {
  for (const wrong of [
    { ...pair, peer: { ...pair.peer, accountId: 'other' } },
    { ...pair, peer: { ...pair.peer, computerId: 'other' } },
    { ...pair, peer: { ...pair.peer, protocol: 1 } },
    { ...pair, generation: 'b'.repeat(64) },
    { ...pair, daemonRelease: '0.9.0' },
  ]) assert.equal(authorizeLanRead(host, true, wrong, { settings: true }, 1000), undefined);
  assert.equal(authorizeLanRead(host, false, pair, main, 1000), undefined);
  assert.equal(authorizeLanRead(host, true, pair, { settings: true, write: true } as never, 1000), undefined);
});
