import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { desktopAcceptanceObservers, observeManagedDesktop } from '../scripts/desktop-release/native-acceptance-observers.mjs';
import { macUpdaterArguments, observeMacAcceptance } from '../scripts/desktop-release/native-acceptance-mac.mjs';
import { approve, redeem } from '../scripts/desktop-release/rehearsal/flow.mjs';

const account = 'account-fixture';
const computer = 'e4ca1a9d-6a31-45ad-ae22-95bc9e3c414f';
const device = '98d5a0d9-1167-4a03-931d-9842d18be819';
const pairedAt = '2026-12-31T00:00:00Z';
const code = '1234567890ABCDEF12345678';
const identity = { user: 'user_fixture', account, ticket: 'fixture', expiresAt: Math.floor(Date.now() / 1000) + 600 };
const view = { auth: 'signed-in', account: { id: account }, connected: true, workReady: true, localComputerId: computer,
  device: { id: device }, presence: { computer: { id: computer, pairedAt }, daemonConnected: true,
    runtime: { managedUpdates: 1, appVersion: '0.19.0' } } };
const local = { verifiedLocal: true, computerId: computer, activeWork: false };
const once = async check => {
  const result = await check();
  assert(result, 'Ready state was not observed');
  return result;
};

async function fixture(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'desktop-observer-')));
  t.after(() => rm(home, { recursive: true, force: true }));
  const profile = join(home, 'profile'), daemonData = join(home, '.lucidity');
  await mkdir(profile);
  await mkdir(daemonData);
  await writeFile(join(profile, 'desktop-device-id'), device);
  await writeFile(join(daemonData, 'computer-id'), computer);
  return { binary: join(home, 'app', 'Lucidity'), home, profile, daemonData };
}

test('managed readiness observes the account and both on-disk identities', async t => {
  const roots = await fixture(t);
  let current = view;
  let info = local;
  const app = { evaluate: async (_fn, method) => method === 'connection' ? current : method === 'computerSetupInfo' ? info : true };
  const options = { ...roots, account, daemon: '0.19.0' };
  assert.deepEqual(await observeManagedDesktop(app, options, once), { account, computer, device, pairedAt });
  info = { ...local, activeWork: true };
  await assert.rejects(observeManagedDesktop(app, options, once), /idle local computer/);
  info = { ...local, activeWork: undefined };
  await assert.rejects(observeManagedDesktop(app, { ...options, requireIdle: true }, once), /idle local computer/);
  info = local;
  current = { ...view, account: { id: 'other' } };
  await assert.rejects(observeManagedDesktop(app, options, once), /different account/);
  current = { ...view, device: { id: computer } };
  await assert.rejects(observeManagedDesktop(app, options, once), /observed data root/);
  current = view;
  await assert.rejects(observeManagedDesktop(app, { ...options, daemon: '0.20.0' }, once), /Ready state/);
  await assert.rejects(observeManagedDesktop(app, { ...options, previous: { account, computer, device, pairedAt: 'changed' } }, once),
    /pairing changed/);
  await writeFile(join(roots.daemonData, 'computer-id'), device);
  await assert.rejects(observeManagedDesktop(app, options, once), /observed data root/);
});

test('observers pair once, reopen the retained profile for upgrade, and clean up on failure', async t => {
  for (const mode of ['fresh', 'upgrade', 'rejected-upgrade', 'installer-failed', 'foreign-device',
    'retention-failed', 'retention-cleanup-failed']) await t.test(mode, async t => {
    const installed = await fixture(t);
    let current = { auth: 'signed-out' };
    let daemon = mode === 'fresh' ? '0.20.0' : '0.19.0';
    const calls = [];
    const app = { evaluate: async (_fn, method, input) => {
      if (input === 'Sign in') { current = { auth: 'waiting', approvalCode: code }; calls.push('sign-in'); }
      if (input === 'Use this computer') {
        current = { ...view, presence: { ...view.presence, runtime: { managedUpdates: 1, appVersion: daemon } } };
        calls.push('setup');
      }
      if (method === 'connection') return current;
      if (method === 'computerSetupInfo') return local;
      if (method === 'disconnectComputer') {
        assert.deepEqual(input, { expectedComputerId: computer, expectedPairedAt: pairedAt });
        calls.push('disconnect');
        return { status: 'disconnected' };
      }
      if (method === 'signOut') { calls.push('revoke'); return { auth: 'signed-out' }; }
      return true;
    } };
    const browser = { navigate: async () => {}, evaluate: async fn => {
      if (fn === redeem) calls.push('redeem');
      if (fn === approve) current = { ...view, presence: { computer: null } };
      if (String(fn).includes('Clerk.signOut')) calls.push('browser sign-out');
      return true;
    } };
    const retention = mode.startsWith('retention-') || mode === 'upgrade' ? {
      async prepare(page, scope) {
        assert.equal(page, app);
        assert.equal(scope.daemon, '0.19.0');
        calls.push('prepare retention');
      },
      async verify(page, scope) {
        assert.equal(page, app);
        assert.equal(scope.daemon, '0.20.0');
        calls.push('verify retention');
        if (mode === 'retention-failed') throw Error('Retention observation failed');
      },
      async cleanup(page, scope) {
        assert.equal(page, app);
        assert.equal(scope.computer, computer);
        calls.push('restore retention');
        if (mode === 'retention-cleanup-failed') throw Error('Retention cleanup failed');
      },
    } : undefined;
    const observers = desktopAcceptanceObservers({ browser, identity, daemon: '0.20.0', baselineDaemon: '0.19.0', retention,
      stage: () => {}, wait: once, async openDesktop(context, reopen) {
        assert.deepEqual(context, installed);
        calls.push(reopen ? 'reopen' : 'open');
        if (reopen) current = { ...current, presence: { ...current.presence,
          runtime: { managedUpdates: 1, appVersion: '0.20.0' } } };
        if (reopen && mode === 'foreign-device') current = { ...current, device: { id: computer } };
        return { app, close: async saveDrafts => { calls.push(saveDrafts ? 'close preserving drafts' : 'close'); } };
      } });
    try {
      if (mode === 'fresh') await observers.candidate(installed);
      else {
        assert.deepEqual(await observers.baseline(installed), { profile: ['desktop-device-id'], daemonData: ['computer-id'] });
        if (mode === 'upgrade' || mode === 'retention-cleanup-failed') await observers.candidate(installed);
        if (mode === 'retention-failed') await assert.rejects(observers.candidate(installed), /observation failed/);
        if (mode === 'rejected-upgrade') await assert.rejects(observers.candidate({ ...installed, profile: 'other' }), /original/);
        if (mode === 'foreign-device') await assert.rejects(observers.candidate(installed), /pairing changed/);
      }
    } finally {
      if (mode === 'foreign-device') await assert.rejects(observers.finish(), /different Desktop profile/);
      else if (mode === 'retention-cleanup-failed') await assert.rejects(observers.finish(), /cleanup failed/);
      else await observers.finish();
    }
    const reopen = mode === 'fresh' ? [] : retention
      ? ['prepare retention', 'close preserving drafts', 'reopen', 'verify retention', 'restore retention']
      : ['close', 'reopen'];
    const revoke = mode === 'foreign-device' ? [] : ['disconnect', 'revoke'];
    assert.deepEqual(calls, ['open', 'sign-in', 'redeem', 'setup', ...reopen, ...revoke, 'browser sign-out', 'close']);
  });
});

test('authenticated installation refuses a runner without the exact main workflow', async () => {
  await assert.rejects(observeMacAcceptance({}), /disposable hosted Mac|reviewed main candidate/);
});

test('cleanup accepts only the updater tied to the disposable Mac home', async t => {
  const { home, daemonData } = await fixture(t);
  const args = [join(daemonData, 'desktop-bootstrap', 'seal', 'node'),
    join(daemonData, 'managed', 'runtimes', 'version', 'dist', 'updateService.js'),
    join(daemonData, 'managed', 'bootstrap.json')];
  const definition = { Label: 'my.lucidity.updater', WorkingDirectory: home, ProgramArguments: args };
  assert.deepEqual(macUpdaterArguments(definition, home), args);
  for (const change of [{ Label: 'my.lucidity.daemon' }, { WorkingDirectory: '/different' },
    { ProgramArguments: ['/bin/node', ...args.slice(1)] },
    { ProgramArguments: [...args.slice(0, 2), '/different/bootstrap.json'] }]) {
    assert.throws(() => macUpdaterArguments({ ...definition, ...change }, home), /disposable daemon directory/);
  }
});
