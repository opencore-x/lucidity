import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ComputerSetupInfo, ConnectionView } from './protocol.js';
import { canChangePairing, keepsDesktopOpen, migrateDesktopPairing, readPairing, readyComputer, sameComputerName, verifiedLocalComputer } from './onboarding.js';

const computer = { id: 'paired-computer', name: 'Example PC', pairedAt: '2026-12-17T10:00:00Z', lastSeenAt: '2026-12-17T12:00:00Z' };
const online = { auth: 'signed-in', connected: true, workReady: true,
  presence: { daemonConnected: true, computer } } as ConnectionView;
const info: ComputerSetupInfo = { computerId: computer.id, localName: 'Example PC', platform: 'win32', status: 'idle' };
const storage = (values: Record<string, string> = {}) => ({ getItem: (key: string) => values[key] ?? null });

test('a legacy completion or skip upgrades only once the real pairing is healthy', () => {
  const previous = storage({ 'desktop-onboarding:owner': 'done', 'desktop-mode:owner': 'code' });
  assert.equal(readPairing('owner', previous), undefined);
  assert.equal(migrateDesktopPairing(online, 'owner', previous), computer.id);
  assert.equal(migrateDesktopPairing({ ...online, connected: false }, 'owner', previous), undefined);
  assert.equal(migrateDesktopPairing({ ...online, presence: { ...online.presence!, computer: null } }, 'owner', previous), undefined);
  assert.equal(migrateDesktopPairing(online, 'different-account', previous), undefined);
  assert.equal(migrateDesktopPairing(online, 'owner', storage({ 'desktop-onboarding:owner': 'done', 'desktop-computer-pairing:owner': '' })), undefined);
});

test('a previous verified pairing survives offline launch and unknown presence', () => {
  const saved = readPairing('owner', storage({ 'desktop-computer-pairing:owner': computer.id }));
  assert.equal(keepsDesktopOpen({ ...online, connected: false, presence: null }, saved), true);
  assert.equal(keepsDesktopOpen({ ...online, presence: null }, saved), true);
  assert.equal(keepsDesktopOpen({ ...online, presence: { ...online.presence!, computer: null } }, saved), false);
  assert.equal(keepsDesktopOpen({ ...online, presence: { ...online.presence!, computer: { ...computer, id: 'new' } } }, saved), false);
});

test('a matching name or editor endpoint never verifies local identity', () => {
  assert.equal(sameComputerName('example PC', computer.name), true);
  const stale = { ...online, localComputerId: computer.id };
  assert.equal(verifiedLocalComputer(stale, { ...info, verifiedLocal: false }), false);
  assert.equal(verifiedLocalComputer(stale), false);
  assert.equal(verifiedLocalComputer(online, { ...info, verifiedLocal: true }), true);
  assert.equal(verifiedLocalComputer(online, { ...info, computerId: 'new', verifiedLocal: true }), false);
});

test('destructive actions require the current exact pairing and an idle or settled operation', () => {
  assert.equal(canChangePairing(online, info, computer.id), true);
  assert.equal(canChangePairing(online, { ...info, status: 'checking' }, computer.id), false);
  assert.equal(canChangePairing(online, info, 'different'), false);
  const changed = { ...online, presence: { ...online.presence!, computer: { ...computer, id: 'new' } } };
  assert.equal(canChangePairing(changed, { ...info, status: 'changed', computerId: 'new' }, computer.id), false);
  assert.equal(canChangePairing(changed, { ...info, status: 'changed', computerId: 'new' }, 'new'), true);
  assert.equal(canChangePairing({ ...online, connected: false }, info, computer.id), false);
  assert.equal(readyComputer(online), undefined, 'a socket without a runtime cannot finish setup');
  const registered = { ...online, presence: { ...online.presence!, runtime: { protocol: 1 } } } as ConnectionView;
  assert.equal(readyComputer(registered), computer.id);
  assert.equal(readyComputer({ ...registered, workReady: false }), undefined);
});
