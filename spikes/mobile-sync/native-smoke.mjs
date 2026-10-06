// Run only on disposable CI simulators/emulators. Never targets a physical device.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startNativeFixture } from './native-fixture.mjs';

const [candidate, platform] = process.argv.slice(2);
assert(['powersync', 'watermelondb'].includes(candidate), 'Specify candidate');
assert(['ios', 'android'].includes(platform), 'Specify ios or android');
assert.equal(process.env.CI, 'true', 'This runner is restricted to disposable CI machines');
const root = resolve(import.meta.dirname, candidate, 'native');
const evidence = join(root, '.evidence', platform);
mkdirSync(evidence, { recursive: true });
const config = existsSync(join(root, 'app.json'))
  ? JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'))
  : createRequire(import.meta.url)(join(root, 'app.config.js'));
const appId = platform === 'ios' ? config.expo.ios.bundleIdentifier : config.expo.android.package;
assert(appId.startsWith('my.lucidity.syncpilot.'), 'Refusing non-pilot app ID');
const resultName = 'sync-pilot-native.json';

function command(bin, args, { capture = false, optional = false, cwd = root } = {}) {
  const result = spawnSync(bin, args, {
    cwd, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, CI: 'true' },
  });
  if (!optional && (result.error || result.status !== 0)) {
    throw new Error(`${bin} ${args.join(' ')} failed: ${result.error?.message || result.stderr || result.status}`);
  }
  return result.status === 0 ? result.stdout?.trim() : undefined;
}

async function waitResult(read) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const raw = read();
    if (raw) {
      let value;
      try { value = JSON.parse(raw); } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        // The native process may still be writing the evidence file.
        await delay(1000);
        continue;
      }
      assert(!value.error, value.error);
      assert.equal(typeof value.restored, 'boolean');
      assert.equal(typeof value.markerId, 'string');
      assert(value.markerId.length > 0);
      return value;
    }
    await delay(1000);
  }
  throw new Error('Native SQLite result did not arrive in 120 seconds');
}

function artifactBytes(path) {
  const stat = statSync(path);
  return stat.isDirectory()
    ? readdirSync(path).reduce((sum, name) => sum + artifactBytes(join(path, name)), 0)
    : stat.size;
}

let stop;
let diagnostics;
let artifact;
let fixture;
try {
  let launch;
  let read;
  let clearResult;
  let configure;
  let reconnect = () => {};
  if (platform === 'ios') {
    const devices = JSON.parse(command('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], { capture: true }));
    const device = Object.entries(devices.devices).filter(([runtime]) => runtime.includes('iOS'))
      .sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true }))
      .flatMap(([, list]) => list).find(value => value.name.startsWith('iPhone'));
    assert(device, 'No available iPhone simulator');
    const udid = device.udid;
    command('xcrun', ['simctl', 'boot', udid], { optional: true });
    command('xcrun', ['simctl', 'bootstatus', udid, '-b']);
    const workspace = readdirSync(join(root, 'ios')).find(file => file.endsWith('.xcworkspace'));
    assert(workspace, 'No prebuilt iOS workspace');
    const scheme = workspace.replace(/\.xcworkspace$/, '');
    const derived = join(root, '.derived');
    command('xcodebuild', ['-workspace', join('ios', workspace), '-scheme', scheme,
      '-configuration', 'Release', '-sdk', 'iphonesimulator', '-destination', `id=${udid}`,
      '-derivedDataPath', derived, 'CODE_SIGNING_ALLOWED=NO', 'build']);
    const products = join(derived, 'Build', 'Products', 'Release-iphonesimulator');
    artifact = join(products, readdirSync(products).find(file => file.endsWith('.app')));
    command('xcrun', ['simctl', 'uninstall', udid, appId], { optional: true });
    command('xcrun', ['simctl', 'install', udid, artifact]);
    const container = command('xcrun', ['simctl', 'get_app_container', udid, appId, 'data'], { capture: true });
    const resultPath = join(container, 'Documents', resultName);
    configure = phase => {
      mkdirSync(join(container, 'Documents'), { recursive: true });
      writeFileSync(join(container, 'Documents', 'sync-pilot-config.json'), JSON.stringify({ phase, endpoint: 'http://127.0.0.1:55387' }));
    };
    launch = () => command('xcrun', ['simctl', 'launch', udid, appId]);
    stop = () => command('xcrun', ['simctl', 'terminate', udid, appId], { optional: true });
    read = () => existsSync(resultPath) ? readFileSync(resultPath, 'utf8') : undefined;
    clearResult = () => rmSync(resultPath, { force: true });
    diagnostics = () => command('xcrun', ['simctl', 'io', udid, 'screenshot', join(evidence, 'screen.png')], { optional: true });
    writeFileSync(join(evidence, 'device.json'), JSON.stringify(device, null, 2));
  } else {
    const serial = command('adb', ['get-serialno'], { capture: true });
    assert(serial?.startsWith('emulator-'), 'Refusing non-emulator Android device');
    const adb = args => command('adb', ['-s', serial, ...args], { capture: true });
    artifact = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
    assert(existsSync(artifact), 'Build the release APK first');
    adb(['root']);
    adb(['wait-for-device']);
    // Restarting adbd as root can race Android's service registration after boot.
    const readyDeadline = Date.now() + 120_000;
    let ready = false;
    while (Date.now() < readyDeadline) {
      const services = command('adb', ['-s', serial, 'shell', 'service', 'list'], { capture: true, optional: true }) ?? '';
      ready = ['activity:', 'package:', 'connectivity:', 'wifi:'].every(service => services.includes(service));
      if (ready) break;
      await delay(1000);
    }
    assert(ready, 'Android system services did not become ready after restarting adbd');
    assert.equal(adb(['shell', 'id', '-u']), '0', 'Use a rootable google_apis emulator image');
    command('adb', ['-s', serial, 'uninstall', appId], { optional: true });
    adb(['install', artifact]);
    const resultPath = `/data/user/0/${appId}/files/${resultName}`;
    configure = phase => {
      const configFile = join(evidence, 'config.json');
      writeFileSync(configFile, JSON.stringify({ phase, endpoint: 'http://127.0.0.1:55387' }));
      adb(['shell', 'mkdir', '-p', `/data/user/0/${appId}/files`]);
      adb(['push', configFile, `/data/user/0/${appId}/files/sync-pilot-config.json`]);
      const uid = adb(['shell', 'stat', '-c', '%u', `/data/user/0/${appId}`]);
      assert(/^\d+$/.test(uid), 'Could not read the fixture app UID');
      adb(['shell', 'chown', '-R', `${uid}:${uid}`, `/data/user/0/${appId}/files`]);
    };
    reconnect = () => {
      adb(['shell', 'cmd', 'connectivity', 'airplane-mode', 'disable']);
      adb(['shell', 'svc', 'wifi', 'enable']);
      adb(['reverse', 'tcp:55387', 'tcp:55387']);
    };
    launch = () => adb(['shell', 'monkey', '-p', appId, '-c', 'android.intent.category.LAUNCHER', '1']);
    stop = () => adb(['shell', 'am', 'force-stop', appId]);
    read = () => command('adb', ['-s', serial, 'shell', 'cat', resultPath], { capture: true, optional: true });
    clearResult = () => adb(['shell', 'rm', '-f', resultPath]);
    diagnostics = () => {
      writeFileSync(join(evidence, 'logcat.txt'), adb(['logcat', '-d']));
      adb(['shell', 'screencap', '-p', '/data/local/tmp/sync-pilot.png']);
      adb(['pull', '/data/local/tmp/sync-pilot.png', join(evidence, 'screen.png')]);
    };
    // Some emulator images have no phone service. Connectivity owns airplane mode.
    adb(['shell', 'cmd', 'connectivity', 'airplane-mode', 'enable']);
    adb(['shell', 'svc', 'wifi', 'disable']);
    assert.equal(adb(['shell', 'settings', 'get', 'global', 'airplane_mode_on']), '1');
  }

  if (candidate === 'powersync') configure('offline-create');
  launch();
  const first = await waitResult(read);
  writeFileSync(join(evidence, 'first-launch.json'), JSON.stringify(first, null, 2));
  assert.equal(first.restored, false, 'First launch must perform a new durable write');
  stop();
  clearResult(); // Remove evidence only; leave the SQLite database and pending writes intact.
  if (candidate === 'powersync') configure('offline-restart');
  launch();
  const second = await waitResult(read);
  writeFileSync(join(evidence, 'relaunch.json'), JSON.stringify(second, null, 2));
  assert.equal(second.restored, true, 'Relaunch must restore the SQLite record');
  assert.equal(second.markerId, first.markerId, 'Relaunch must read the same record');
  const phases = [first, second];
  if (candidate === 'powersync') {
    // No server was listening during either offline launch.
    fixture = await startNativeFixture();
    reconnect();
    for (const phase of ['reconnect', 'recovery-restart', 'upgrade-prepare', 'upgrade-restart']) {
      stop();
      clearResult();
      configure(phase);
      launch();
      const result = await waitResult(read);
      if (!phase.startsWith('upgrade-')) assert.equal(result.markerId, first.markerId);
      if (phase === 'upgrade-prepare') assert.equal(result.restored, false);
      if (phase === 'upgrade-restart') {
        assert.equal(result.restored, true);
        assert.equal(result.markerId, phases.at(-1).markerId);
        assert.equal(result.operationId, phases.at(-1).operationId);
      }
      assert.equal(result.phase, phase);
      phases.push(result);
      writeFileSync(join(evidence, phase + '.json'), JSON.stringify(result, null, 2));
    }
    fixture.verify();
    writeFileSync(join(evidence, 'http-receipts.json'), JSON.stringify({ receipts: [...fixture.receipts], events: fixture.events }, null, 2));
  }
  const sourceHashes = candidate === 'powersync' ? Object.fromEntries(
    ['task-schema.ts', 'task-queries.ts', 'task-recurrence.ts', 'task-occurrence-source.ts'].map(name => [
      name, createHash('sha256').update(readFileSync(resolve(root, '../../../../apps/mobile/lib/local-sync', name))).digest('hex'),
    ]),
  ) : undefined;
  const performance = candidate === 'powersync' ? phases.find(phase => phase.phase === 'recovery-restart')?.performance : undefined;
  if (candidate === 'powersync') {
    assert.equal(performance?.dataset.tasks, 1100, 'Missing native performance evidence');
    assert(performance.dataset.occurrences >= 11000);
    assert(performance.nativeRuntime.hermes, 'Expected the embedded Hermes runtime');
    writeFileSync(join(evidence, 'performance.json'), JSON.stringify({
      ...performance, sourceHashes,
      sourceRevision: process.env.GITHUB_SHA ?? command('git', ['rev-parse', 'HEAD'], { capture: true }),
      versions: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies,
    }, null, 2));
  }
  writeFileSync(join(evidence, 'result.json'), JSON.stringify({
    candidate, platform, status: 'passed', appId, artifact, first, second, phases,
    sourceRevision: process.env.GITHUB_SHA ?? command('git', ['rev-parse', 'HEAD'], { capture: true }),
    nativeAppBytes: artifactBytes(artifact),
    sourceHashes, performance,
    sizeScope: platform === 'ios' ? 'Unsigned simulator .app contents, not App Store download size' : 'x86_64 emulator release APK, not Play Store download size',
    scope: candidate === 'powersync'
      ? 'Production task schema, stores, SQL queries and connector on native SQLite/Hermes. HTTP receipt fixture, no real Clerk session, full application UI or PowerSync download stream.'
      : 'Native adapter local persistence only; network replication acceptance is separate',
    offlineScope: platform === 'android' ? 'Emulator airplane mode with Wi-Fi disabled' : 'iOS Simulator with no sync endpoint listening; simulator has no physical airplane mode',
    versions: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies,
  }, null, 2));
  console.log(`NATIVE_RESTART_PASS ${candidate} ${platform}`);
} catch (error) {
  writeFileSync(join(evidence, 'result.json'), JSON.stringify({ candidate, platform, status: 'failed', error: error.stack }, null, 2));
  throw error;
} finally {
  try { diagnostics?.(); } finally {
    stop?.();
    await fixture?.close();
  }
}
