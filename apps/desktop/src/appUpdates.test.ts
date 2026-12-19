import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { AppUpdateChecks, UPDATE_CHECK_INTERVAL, type AppUpdater, type AppUpdateStatus } from './appUpdates.js';

const unexpected = (error: unknown) => { throw error; };
const version = '1.2.0';
const result = { isUpdateAvailable: true, updateInfo: { version, files: [
  { url: 'setup.dmg', size: 100 }, { url: 'update.zip', size: 120 }, { url: 'update.exe', size: 130 },
] } };
function fake(checkForUpdates: AppUpdater['checkForUpdates'] = async () => result,
  downloadUpdate: AppUpdater['downloadUpdate'] = async () => assert.fail('Unexpected download')): AppUpdater {
  return { autoDownload: true, autoInstallOnAppQuit: false, allowDowngrade: true, allowPrerelease: true, checkForUpdates, downloadUpdate };
}

test('startup, resume and periodic checks only discover updates and stop on quit', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  let calls = 0;
  const updater = fake(async () => { calls++; return result; });
  const checks = new AppUpdateChecks(updater, unexpected);
  checks.start();
  checks.start();
  await checks.check();
  assert.equal(calls, 1);
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.allowPrerelease, false);
  context.mock.timers.tick(UPDATE_CHECK_INTERVAL);
  await checks.check();
  assert.equal(calls, 2);
  assert.deepEqual(checks.state, { kind: 'available', version, size: 130 });
  checks.stop();
  context.mock.timers.tick(UPDATE_CHECK_INTERVAL);
  checks.start();
  await checks.check();
  await checks.download(version);
  assert.equal(calls, 2);
});

test('stale consent cannot download a newer version discovered during a refresh', async () => {
  let latest = result;
  const checks = new AppUpdateChecks(fake(async () => latest), unexpected);
  await checks.download(version);
  await checks.check();
  await checks.download('different');
  latest = { ...result, updateInfo: { ...result.updateInfo, version: '1.3.0' } };
  await Promise.all([checks.check(), checks.download(version)]);
  assert.deepEqual(checks.state, { kind: 'available', version: '1.3.0', size: 130 });
});

test('Mac reports ZIP size, serializes transfer and waits for native staging before restart', async () => {
  const native = new EventEmitter();
  const events: AppUpdateStatus[] = [];
  let downloads = 0, calls = 0;
  const checks = new AppUpdateChecks(fake(async () => { calls++; return result; }, async () => { downloads++; }),
    unexpected, status => events.push(status), native);
  await checks.check();
  const transfer = checks.download(version);
  await checks.download(version);
  assert.equal(checks.check(), transfer);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(downloads, 1);
  checks.progress({ transferred: 1, total: 0 });
  checks.progress({ transferred: NaN, total: 1 });
  checks.progress({ transferred: 40, total: 35 });
  assert.deepEqual(checks.state, { kind: 'downloading', version, size: 120 });
  checks.progress({ transferred: 20, total: 35 });
  native.emit('update-downloaded');
  await transfer;
  checks.progress({ transferred: 35, total: 35 });
  await checks.check();
  assert.equal(calls, 1);
  assert.equal(native.listenerCount('error'), 0);
  assert.deepEqual(events, [
    { kind: 'checking' }, { kind: 'available', version, size: 120 },
    { kind: 'downloading', version, size: 120 },
    { kind: 'downloading', version, size: 120, transferred: 20, total: 35 },
    { kind: 'ready', version },
  ]);
  checks.installationFailed();
  await checks.check();
  assert.deepEqual(checks.state, { kind: 'install-failed', version });
});

test('a failed transfer or native stage releases listeners and requires a fresh retry', async () => {
  const native = new EventEmitter();
  const errors: unknown[] = [];
  let attempts = 0;
  const checks = new AppUpdateChecks(fake(undefined, async () => {
    if (++attempts === 1) throw Error('offline');
    if (attempts === 2) native.emit('error', Error('staging failed'));
    else native.emit('update-downloaded');
  }), error => errors.push(error), undefined, native);
  await checks.check();
  for (let attempt = 1; attempt <= 2; attempt++) {
    await checks.download(version);
    assert.equal(native.listenerCount('update-downloaded'), 0);
    assert.equal(native.listenerCount('error'), 0);
    await checks.check();
    assert.equal(attempts, attempt);
    assert.deepEqual(checks.state, { kind: 'download-failed', version, size: 120 });
  }
  await checks.download(version);
  assert.deepEqual(checks.state, { kind: 'ready', version });
  assert.equal(errors.length, 2);
});

test('check failures, unavailable and current results never produce an offer', async () => {
  const errors: unknown[] = [];
  let calls = 0;
  const checks = new AppUpdateChecks(fake(async () => {
    if (++calls === 1) throw Error('offline');
    return calls === 2 ? null : { ...result, isUpdateAvailable: false };
  }), error => errors.push(error));
  for (const kind of ['failed', 'unavailable', 'current']) {
    await checks.check();
    await checks.download(version);
    assert.deepEqual(checks.state, { kind });
  }
  assert.equal(errors.length, 1);
});

test('unknown sizes remain unknown and Windows can finish without a native staging event', async () => {
  const checks = new AppUpdateChecks(fake(async () => ({ isUpdateAvailable: true, updateInfo: { version } }), async () => []), unexpected);
  await checks.check();
  assert.deepEqual(checks.state, { kind: 'available', version, size: undefined });
  await checks.download(version);
  assert.deepEqual(checks.state, { kind: 'ready', version });
});
