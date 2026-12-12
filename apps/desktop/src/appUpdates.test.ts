import assert from 'node:assert/strict';
import test from 'node:test';
import { AppUpdateChecks, UPDATE_CHECK_INTERVAL, type AppUpdater, type AppUpdateStatus } from './appUpdates.js';

function fake(checkForUpdates: AppUpdater['checkForUpdates']): AppUpdater {
  return { autoDownload: false, autoInstallOnAppQuit: false, allowDowngrade: true, allowPrerelease: true, checkForUpdates };
}

test('checks at launch and every fifteen minutes, then stops', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  let calls = 0;
  const updater = fake(async () => { calls++; return null; });
  const checks = new AppUpdateChecks(updater, error => { throw error; });
  checks.start();
  checks.start();
  await checks.check();
  assert.equal(calls, 1);
  assert.equal(updater.autoDownload, true);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.allowPrerelease, false);
  context.mock.timers.tick(UPDATE_CHECK_INTERVAL);
  await checks.check();
  assert.equal(calls, 2);
  checks.stop();
  context.mock.timers.tick(UPDATE_CHECK_INTERVAL);
  checks.start();
  await checks.check();
  assert.equal(calls, 2);
});

test('resume and interval checks cannot overlap a download', async () => {
  let finish!: () => void;
  const downloadPromise = new Promise<void>(resolve => { finish = resolve; });
  let calls = 0;
  const checks = new AppUpdateChecks(fake(async () => { calls++; return { updateInfo: { version: '1.2.0' }, downloadPromise }; }), error => { throw error; });
  const first = checks.check();
  await Promise.resolve();
  assert.equal(checks.check(), first);
  assert.equal(calls, 1);
  finish();
  await first;
  await checks.check();
  assert.equal(calls, 2);
  checks.stop();
});

test('a failed check or download retains the app and allows a later retry', async () => {
  const errors: unknown[] = [];
  let calls = 0;
  const checks = new AppUpdateChecks(fake(async () => {
    calls++;
    if (calls === 1) throw Error('offline');
    if (calls === 2) return { updateInfo: { version: '1.2.0' }, downloadPromise: Promise.reject(Error('incomplete download')) };
    return null;
  }), error => { errors.push(error); });
  await checks.check();
  await checks.check();
  await checks.check();
  assert.equal(calls, 3);
  assert.deepEqual(errors.map(error => (error as Error).message), ['offline', 'incomplete download']);
  checks.stop();
});

test('reports check, download and ready states and keeps a ready update through later checks', async () => {
  const statuses: AppUpdateStatus[] = [];
  let finish!: () => void;
  const downloadPromise = new Promise<void>(resolve => { finish = resolve; });
  let calls = 0;
  const checks = new AppUpdateChecks(fake(async () => {
    calls++;
    if (calls === 1) return { updateInfo: { version: '1.1.0' } };
    if (calls === 2) return { updateInfo: { version: '1.2.0' }, downloadPromise };
    throw Error('offline');
  }), () => {}, status => statuses.push(status));
  await checks.check();
  assert.equal(checks.state.kind, 'current');
  const downloading = checks.check();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(checks.state, { kind: 'downloading', version: '1.2.0' });
  finish();
  await downloading;
  await checks.check();
  assert.deepEqual(statuses, [
    { kind: 'checking' }, { kind: 'current' }, { kind: 'checking' },
    { kind: 'downloading', version: '1.2.0' }, { kind: 'ready', version: '1.2.0' },
  ]);
});

test('reports check and download failures, then recovers on retry', async () => {
  const statuses: AppUpdateStatus[] = [];
  const updateInfo = { version: '1.2.0' };
  let calls = 0;
  const checks = new AppUpdateChecks(fake(async () => {
    calls++;
    if (calls === 1) throw Error('offline');
    if (calls === 2) return { updateInfo, downloadPromise: Promise.reject(Error('incomplete download')) };
    return { updateInfo, downloadPromise: Promise.resolve() };
  }), () => {}, status => statuses.push(status));

  for (let i = 0; i < 3; i++) await checks.check();
  assert.deepEqual(statuses, [
    { kind: 'checking' }, { kind: 'failed' },
    { kind: 'checking' }, { kind: 'downloading', version: '1.2.0' }, { kind: 'failed' },
    { kind: 'checking' }, { kind: 'downloading', version: '1.2.0' }, { kind: 'ready', version: '1.2.0' },
  ]);
});
