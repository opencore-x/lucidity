import assert from 'node:assert/strict';
import type { Stats } from 'node:fs';
import { win32 as path } from 'node:path';
import test from 'node:test';
import type { UpdateBootstrap } from './bootstrapConfig.js';
import { enableWindowsDesktopHandover } from './windowsDesktopHandover.js';
import { stopWindowsManagedSupervisor } from './windowsManagedShutdown.js';
import { windowsUpdateServicePlan } from './windowsService.js';

function fixture() {
  const home = 'C:\\Users\\Fixture';
  const daemonDirectory = path.join(home, '.lucidity');
  const directory = path.join(daemonDirectory, 'managed');
  const manifestSha256 = 'a'.repeat(64);
  const bundle = path.join(daemonDirectory, 'desktop-bootstrap', manifestSha256);
  const cwd = path.join(directory, 'runtimes', '0.20.0', 'runtime');
  const node = path.join(bundle, 'node.exe');
  const entry = path.join(cwd, 'dist', 'updateService.js');
  const host = { platform: 'win32', arch: 'x64', home, daemonDirectory, configPath: path.join(directory, 'bootstrap.json'),
    entry, node, systemRoot: 'C:\\Windows' };
  const config: UpdateBootstrap = {
    schema: 1, directory, npmCli: path.join(bundle, 'npm', 'bin', 'npm-cli.js'),
    bundledRuntime: { directory: bundle, manifestSha256 }, channel: 'internal',
    feedUrl: 'https://api.lucidity.my/computer-releases/catalogs/internal.json', keys: {}, pollSeconds: 300,
    release: { version: '0.20.0', stateEpoch: 1, updateProtocol: 1, nodeMinimum: '22.13.0', platforms: ['win32-x64'],
      archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.20.0.tgz', integrity: `sha512-${'A'.repeat(86)}==`, bytes: 1 },
  };
  const sid = 'S-1-5-21-1-2-3-1001';
  const paths: string[] = [], events: string[] = [];
  // Use the real plan sizes without making filesystem or scheduler calls.
  const expectedPlan = windowsUpdateServicePlan({ home, node, supervisorEntry: entry, configPath: host.configPath,
    logs: path.join(daemonDirectory, 'logs'), userSid: sid, systemRoot: host.systemRoot });
  const ops: NonNullable<Parameters<typeof enableWindowsDesktopHandover>[3]> = {
    async sid(powershell) {
      assert.equal(powershell, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
      return sid;
    },
    async path(file) {
      paths.push(file);
      const item = [expectedPlan, ...(expectedPlan.supportFiles ?? [])].find(candidate => candidate.path === file);
      return { size: item ? Buffer.byteLength(item.contents, item.encoding ?? 'utf8') : 1 } as Stats;
    },
    async runtime(store, release) {
      assert.equal(store, path.join(directory, 'runtimes'));
      assert.equal(release, config.release);
      events.push('runtime');
      return { cwd, entry: path.join(cwd, 'dist', 'index.js') };
    },
    async verifyBundle(value, supervisorEntry) {
      assert.equal(value, config);
      assert.equal(supervisorEntry, entry);
      events.push('bundle');
      return node;
    },
    async registration(options) {
      assert.equal(options.taskName, `Lucidity-Updater-${sid}`);
      assert.deepEqual(options.plan, expectedPlan);
      events.push('matching running task');
      return { registered: true, start: [] };
    },
  };
  return { config, host, ops, paths, events };
}

test('only the exact bundled Windows Desktop supervisor publishes after native verification', async () => {
  const f = fixture();
  await enableWindowsDesktopHandover(f.config, f.host, async () => { f.events.push('publish'); }, f.ops);
  assert.deepEqual(f.events, ['runtime', 'bundle', 'matching running task', 'publish']);
  assert.deepEqual(f.paths, [f.host.daemonDirectory, f.config.directory, f.host.configPath,
    f.config.bundledRuntime!.directory, f.host.entry, path.join(f.config.directory, 'windows-updater.xml'),
    path.join(f.config.directory, 'windows-updater.ps1')]);
});

test('other platforms, standalone runtimes and mismatched installed paths cannot publish', async () => {
  const f = fixture();
  const rejectPublish = async () => assert.fail('must not publish');
  for (const change of [{ platform: 'darwin' }, { arch: 'arm64' }, { node: 'C:\\Program Files\\node.exe' },
    { entry: f.host.entry + '.other' }, { configPath: f.host.configPath + '.old' }])
    await enableWindowsDesktopHandover(f.config, { ...f.host, ...change }, rejectPublish, f.ops);
  await enableWindowsDesktopHandover({ ...f.config, bundledRuntime: undefined }, f.host, rejectPublish, f.ops);
  assert.deepEqual(f.paths, []);
  assert.deepEqual(f.events, []);
});

test('ACL failure, changed runtime and inactive or foreign task fail before publication', async () => {
  const f = fixture();
  const rejectPublish = async () => assert.fail('must not publish');
  for (const [ops, message] of [
    [{ ...f.ops, async path() { throw Error('ACL rejected'); } }, /ACL rejected/],
    [{ ...f.ops, async verifyBundle() { return 'different'; } }, /supervisor identity differs/],
    [{ ...f.ops, async registration() { return { registered: false, start: [] }; } }, /enabled and running/],
    [{ ...f.ops, async registration({ plan }: Pick<Parameters<typeof f.ops.registration>[0], 'plan'>) {
      return { registered: true, start: [plan.start] };
    } }, /enabled and running/],
    [{ ...f.ops, async registration() { throw Error('foreign task'); } }, /foreign task/],
  ] as const) await assert.rejects(enableWindowsDesktopHandover(f.config, f.host, rejectPublish, ops), message);
});

test('shutdown refuses a foreign, absent or already stopped task before looking up control', async () => {
  for (const [version, running] of [['candidate', true], ['absent', false], ['previous', false]] as const) {
    await assert.rejects(stopWindowsManagedSupervisor('deliberately unavailable', {
      async inspect() { return { version, running }; },
      async assertStopped() { assert.fail('must not substitute exit proof for authentication'); },
    }), /definition changed|updater to be running/);
  }
});
