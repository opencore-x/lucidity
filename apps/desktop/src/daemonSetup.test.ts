import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, stat, writeFile, rm, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { create } from 'tar';
import { setupArchiveName } from './daemonSetupArchive.js';
import { ComputerSetup } from './computerSetup.js';
import { LocalPairing } from './localPairing.js';
import { DesktopDaemonSetup } from './daemonSetup.js';
import type { ConnectionView } from './protocol.js';
import type { ComputerPresence } from '@lucidity/shared';

async function fixture(t: TestContext, target = `${process.platform}-${process.arch}`, overrides: Record<string, string> = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'desktop-setup-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const payload = path.join(root, 'payload'), retained = path.join(root, 'retained'), managed = path.join(root, 'managed');
  const node = target.startsWith('win32-') ? 'node.exe' : 'node';
  const contents = { [node]: 'fixture executable', 'lucidity/dist/index.js': 'fixture daemon', 'lucidity/bin/lucidity.js': 'fixture CLI',
    'lucidity/package.json': JSON.stringify({ name: '@opencorelabs/lucidity', type: 'module', lucidityUpdate: { protocol: 1 } }),
    'npm/bin/npm-cli.js': 'fixture npm', ...overrides };
  const files: Record<string, string> = {};
  for (const [relative, content] of Object.entries(contents)) {
    await mkdir(path.dirname(path.join(payload, relative)), { recursive: true });
    await writeFile(path.join(payload, relative), content);
    files[relative] = createHash('sha256').update(content).digest('hex');
  }
  const manifest = { schema: 1, platform: target, apiUrl: 'https://fixture.test', files,
    bootstrap: { channel: 'stable', feedUrl: 'https://fixture.test/catalog.json',
      keys: { test: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString() },
      release: { version: '0.9.6', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.9.6.tgz',
        integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: [target], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 } } };
  await writeFile(path.join(payload, 'manifest.json'), JSON.stringify(manifest));
  const installed = path.join(root, 'installed');
  await mkdir(installed);
  await writeFile(path.join(installed, 'manifest.json'), JSON.stringify(manifest));
  await create({ cwd: payload, file: path.join(installed, setupArchiveName), gzip: true }, Object.keys(files));
  let view: ConnectionView = { auth: 'signed-in', account: { id: 'account', name: 'Test', email: 'test@fixture.test' },
    connected: true, presence: { type: 'presence', daemonConnected: false, computer: null } };
  const launches: { executable: string; args: string[]; child: EventEmitter }[] = [];
  const finished: number[] = [];
  const setup = new DesktopDaemonSetup({ payload: installed, retained, managed, target, apiUrl: manifest.apiUrl, view: () => view,
    finished: () => { finished.push(Date.now()); },
    launch: (executable, args) => { const child = new EventEmitter(); launches.push({ executable, args, child }); return child as ChildProcess; } });
  const wait = async (condition: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 200; i++) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
    throw Error('Setup did not settle');
  };
  return { setup, payload, installed, retained, managed, manifest, launches, finished, wait, setView: (value: ConnectionView) => { view = value; }, get view() { return view; } };
}

test('setup retains verified runtime, coalesces clicks and retries without claiming readiness', async t => {
  const f = await fixture(t);
  assert.equal((await f.setup.state()).available, true);
  await assert.rejects(stat(f.retained), { code: 'ENOENT' });
  await Promise.all([f.setup.start(), f.setup.start()]);
  await f.wait(() => f.launches.length === 1);
  const launch = f.launches[0]!;
  assert.ok(launch.executable.startsWith(f.retained + path.sep));
  const slot = path.dirname(launch.executable);
  assert.deepEqual(launch.args, [path.join(slot, 'lucidity/bin/lucidity.js'), 'updates', 'setup', path.join(slot, 'bootstrap.json')]);
  const config = JSON.parse(await readFile(launch.args[3]!, 'utf8'));
  assert.equal(config.directory, f.managed);
  assert.ok(config.npmCli.startsWith(f.retained + path.sep));
  assert.equal(config.bundledRuntime.directory, path.dirname(launch.executable));
  const inventory = await readFile(path.join(config.bundledRuntime.directory, 'manifest.json'));
  assert.equal(createHash('sha256').update(inventory).digest('hex'), config.bundledRuntime.manifestSha256);
  assert.deepEqual(JSON.parse(inventory.toString()), f.manifest);
  assert.deepEqual(await readdir(f.retained), [config.bundledRuntime.manifestSha256]);
  launch.child.emit('exit', 1);
  await f.wait(async () => !(await f.setup.state()).running);
  assert.match((await f.setup.state()).message!, /saved pairing is kept/);
  assert.equal(f.finished.length, 0);
  await f.setup.start(); await f.wait(() => f.launches.length === 2);
  assert.equal(f.launches[1]!.executable, launch.executable);
  f.launches[1]!.child.emit('exit', 0);
  await f.wait(async () => !(await f.setup.state()).running);
  assert.match((await f.setup.state()).message!, /Waiting.*connect/);
  assert.equal(f.finished.length, 1);
});

test('the same archive contract stages Windows and Linux runtime filenames', async t => {
  for (const [target, node] of [['win32-x64', 'node.exe'], ['linux-arm64', 'node']] as const) {
    const f = await fixture(t, target);
    await f.setup.start();
    await f.wait(() => f.launches.length === 1);
    const launch = f.launches[0]!;
    assert.equal(path.basename(launch.executable), node);
    assert.equal(await readFile(launch.executable, 'utf8'), 'fixture executable');
    launch.child.emit('exit', 0);
    await f.wait(async () => !(await f.setup.state()).running);
  }
});

test('Windows and Mac setup reach the packaged CLI with an empty profile and spaces in the path', async t => {
  for (const target of ['win32-x64', 'darwin-arm64']) {
    const f = await fixture(t, target, {
      'lucidity/bin/lucidity.js': await readFile('../../npm/bin/lucidity.js', 'utf8'),
      'lucidity/dist/index.js': 'throw Error("Daemon requires pairing");',
      'lucidity/dist/updateCli.js': `
        import assert from 'node:assert/strict';
        import { readFileSync } from 'node:fs';
        export function runUpdateCli(args) {
          const seed = JSON.parse(readFileSync(args[1], 'utf8'));
          assert.deepEqual(args, ['setup', process.env.EXPECTED_SEED, '--app']);
          assert.equal(seed.directory, process.env.EXPECTED_MANAGED);
          console.log(JSON.stringify({ lucidityBuildSetup: 1, origin: 'http://127.0.0.1:45678', token: 'a'.repeat(64) }));
        }`,
    });
    const home = path.join(f.retained, 'New Profile');
    let closed: Promise<void> | undefined;
    const setup = new DesktopDaemonSetup({ payload: f.installed, target, retained: home, managed: f.managed,
      apiUrl: f.manifest.apiUrl, view: () => f.view, handoffMs: 10_000,
      launch(executable, args) {
        assert.equal(path.basename(executable), target === 'win32-x64' ? 'node.exe' : 'node');
        const child = spawn(process.execPath, args, { cwd: home, windowsHide: true, env: {
          HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot,
          EXPECTED_SEED: path.join(path.dirname(executable), 'bootstrap.json'), EXPECTED_MANAGED: f.managed,
        } });
        closed = new Promise(resolve => child.once('close', () => resolve()));
        return child;
      } });
    try {
      assert.equal(await setup.withSession(async () => 'ready'), 'ready');
    } finally {
      // Windows keeps the working directory locked until the child exits.
      await closed;
    }
  }
});

test('setup refuses a manifest without the CLI even when the daemon entry is present', async t => {
  const f = await fixture(t);
  delete f.manifest.files['lucidity/bin/lucidity.js'];
  await writeFile(path.join(f.installed, 'manifest.json'), JSON.stringify(f.manifest));
  assert.equal((await f.setup.state()).available, false);
  await assert.rejects(stat(f.retained), { code: 'ENOENT' });
});

test('setup rejects a corrupt payload, wrong target and missing payload without launching', async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.payload, 'lucidity/dist/index.js'), 'changed');
  await create({ cwd: f.payload, file: path.join(f.installed, setupArchiveName), gzip: true }, Object.keys(f.manifest.files));
  await f.setup.start(); await f.wait(async () => !(await f.setup.state()).running);
  assert.equal(f.launches.length, 0);
  assert.deepEqual(await readdir(f.retained), [], 'a failed extraction leaves no staged slot');
  await writeFile(path.join(f.installed, 'manifest.json'), JSON.stringify({ ...f.manifest, platform: 'wrong-target' }));
  assert.equal((await f.setup.state()).available, false);
  await rm(f.installed, { recursive: true });
  assert.equal((await f.setup.state()).available, false);
});

test('setup refuses extra, duplicated, linked and truncated archive entries without publishing a slot', async t => {
  const f = await fixture(t);
  const archive = path.join(f.installed, setupArchiveName);
  const entries = Object.keys(f.manifest.files);
  const original = await readFile(archive);
  await writeFile(path.join(f.payload, 'extra'), 'unlisted');
  await symlink(path.join(f.payload, 'extra'), path.join(f.payload, 'linked'), 'file');
  const assertRejected = async () => {
    assert.equal((await f.setup.state()).available, true, 'status does not parse the archive');
    await f.setup.start();
    await f.wait(async () => !(await f.setup.state()).running);
    assert.equal(f.launches.length, 0);
    assert.deepEqual(await readdir(f.retained), []);
  };
  for (const list of [[...entries, 'extra'], [...entries, entries[0]!], entries.filter(file => file !== 'lucidity/dist/index.js')]) {
    await create({ cwd: f.payload, file: archive, gzip: true }, list);
    await assertRejected();
  }
  await rm(path.join(f.payload, 'lucidity/dist/index.js'));
  await symlink(path.join(f.payload, 'extra'), path.join(f.payload, 'lucidity/dist/index.js'), 'file');
  await create({ cwd: f.payload, file: archive, gzip: true }, entries);
  await assertRejected();
  await writeFile(archive, original.subarray(0, Math.floor(original.length / 2)));
  await assertRejected();
  await writeFile(archive, original);
  await f.setup.start();
  await f.wait(() => f.launches.length === 1);
  f.launches[0]!.child.emit('exit', 0);
  await f.wait(async () => !(await f.setup.state()).running);
});

test('setup verifies an existing slot before reuse and preserves it on failure', async t => {
  const f = await fixture(t);
  await f.setup.start();
  await f.wait(() => f.launches.length === 1);
  const launch = f.launches[0]!;
  launch.child.emit('exit', 0);
  await f.wait(async () => !(await f.setup.state()).running);
  const extra = path.join(path.dirname(launch.executable), 'lucidity/unlisted.js');
  await writeFile(extra, 'unlisted');
  await f.setup.start();
  await f.wait(async () => !(await f.setup.state()).running);
  assert.equal(f.launches.length, 1);
  assert.equal(await readFile(extra, 'utf8'), 'unlisted');
});

test('setup never replaces another paired host or launches after an account switch', async t => {
  const f = await fixture(t);
  const original = f.view;
  f.setView({ ...original, presence: { type: 'presence', daemonConnected: false, computer: {
    id: 'other-host', name: 'Other', pairedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() } } });
  await assert.rejects(f.setup.start(), /another paired computer/);
  f.setView({ ...original, connected: false });
  await assert.rejects(f.setup.start(), /Reconnect/);
  f.setView(original);
  const starting = f.setup.start();
  f.setView({ ...original, account: { ...original.account!, id: 'changed-account' } });
  await starting; await f.wait(async () => !(await f.setup.state()).running);
  assert.equal(f.launches.length, 0);
});

test('payload staging compresses only verified inventory and detects post-signing changes', async t => {
  const f = await fixture(t);
  f.manifest.apiUrl = 'https://api.lucidity.build';
  await writeFile(path.join(f.payload, 'manifest.json'), JSON.stringify(f.manifest));
  await writeFile(path.join(f.payload, 'unlisted-secret.txt'), 'excluded');
  const destination = path.join(path.dirname(f.payload), 'packed');
  const args = ['--import', 'tsx', 'scripts/stage-daemon-setup.ts', f.payload, destination, f.manifest.platform];
  const packed = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }));
  assert.deepEqual((await readdir(destination)).sort(), ['manifest.json', setupArchiveName]);
  const size = (await stat(path.join(destination, setupArchiveName))).size;
  assert.equal(size, packed.archiveBytes);
  assert.equal(await readFile(path.join(destination, 'manifest.json'), 'utf8'), JSON.stringify(f.manifest));
  await assert.rejects(readFile(path.join(destination, 'unlisted-secret.txt')));
  const verify = ['--import', 'tsx', 'scripts/stage-daemon-setup.ts', destination, destination, f.manifest.platform,
    '--verify-only', `${packed.manifestSha256}:${packed.archiveSha256}`];
  execFileSync(process.execPath, verify, { stdio: 'pipe' });
  await writeFile(path.join(destination, 'manifest.json'), JSON.stringify({ ...f.manifest,
    bootstrap: { ...f.manifest.bootstrap, feedUrl: 'https://fixture.test/changed' } }));
  assert.throws(() => execFileSync(process.execPath, verify, { stdio: 'pipe' }));
  await writeFile(path.join(destination, 'manifest.json'), JSON.stringify(f.manifest));
  await writeFile(path.join(destination, setupArchiveName), 'mutated after signing');
  assert.throws(() => execFileSync(process.execPath, verify, { stdio: 'pipe' }));
});

test('payload rejects traversal, credentials and symbolic links', async t => {
  const f = await fixture(t);
  const verifier = new DesktopDaemonSetup({ payload: f.payload, retained: f.retained, managed: f.managed,
    apiUrl: f.manifest.apiUrl, view: () => f.view });
  for (const relative of ['../escape', 'lucidity/../../escape', 'lucidity/.env', 'lucidity/private.p8',
    'lucidity/AUX.js', 'npm/.npmrc', 'Lucidity/dist/index.js']) {
    await writeFile(path.join(f.payload, 'manifest.json'), JSON.stringify({ ...f.manifest,
      files: { ...f.manifest.files, [relative]: 'a'.repeat(64) } }));
    await assert.rejects(verifier.verifyPayload());
  }
  await writeFile(path.join(f.payload, 'manifest.json'), JSON.stringify(f.manifest));
  const entry = path.join(f.payload, 'lucidity/dist/index.js');
  await rm(entry);
  await writeFile(path.join(f.payload, 'outside.js'), 'fixture entry');
  await symlink(path.join(f.payload, 'outside.js'), entry);
  await assert.rejects(verifier.verifyPayload(), /verification failed/);
});

async function appFixture(t: TestContext, options: { handoff?: string; onCall?: (route: string) => Promise<void> } = {}) {
  const f = await fixture(t);
  const origin = 'http://127.0.0.1:45678', token = 'a'.repeat(64);
  const calls: string[] = [], children: { args: string[]; child: EventEmitter & { stdout: PassThrough; killed: number } }[] = [];
  const finished: number[] = [];
  let view: ConnectionView = { auth: 'signed-out', connected: false, presence: null };
  const setup = new DesktopDaemonSetup({ payload: f.installed, retained: f.retained, managed: f.managed, apiUrl: f.manifest.apiUrl,
    view: () => view, finished: () => { finished.push(Date.now()); },
    handoffMs: 2_000,
    launch: (executable, args, _, app) => {
      assert.equal(app, true);
      const slot = path.dirname(executable);
      assert.deepEqual(args, [path.join(slot, 'lucidity/bin/lucidity.js'), 'updates', 'setup', path.join(slot, 'bootstrap.json'), '--app']);
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), killed: 0, kill() { child.killed++; child.emit('exit', null); return true; } });
      children.push({ args, child });
      setImmediate(() => child.stdout.write(options.handoff ?? JSON.stringify({ lucidityBuildSetup: 1, origin, token }) + '\n'));
      return child as unknown as ChildProcess;
    },
    fetch: async (url, init) => {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('Origin'), origin);
      assert.equal(headers.get('X-Setup-Token'), token);
      const route = String(url).slice(origin.length + 5);
      calls.push(route);
      await options.onCall?.(route);
      if (route === 'poll') return Response.json({ status: 'pending' });
      if (route === 'state') return Response.json({ existing: false });
      if (route === 'begin') return Response.json({ code: 'C0FFEE00C0FFEE00C0FFEE00' });
      if (route === 'start-background') setTimeout(() => children.at(-1)!.child.emit('exit', 0), 5);
      return Response.json({ ok: true });
    } });
  return { ...f, setup, calls, children, finished };
}

test('local setup uses a private session only when requested, and releases it on error', async t => {
  const f = await appFixture(t);
  await f.setup.state();
  assert.equal(f.children.length, 0);
  await assert.rejects(f.setup.withSession(async call => {
    assert.equal(f.children[0]!.args.at(-1), '--app');
    assert.equal((await f.setup.state()).running, true);
    await assert.rejects(f.setup.withSession(async () => {}), /already running/);
    await call('state');
    throw Error('lost network');
  }), /lost network/);
  assert.equal(f.children[0]!.child.killed, 1);
  assert.deepEqual(f.calls, ['state']);
  await f.setup.withSession(call => call('start-background'));
  await f.wait(() => f.finished.length === 1);
  assert.equal(f.children[1]!.child.killed, 0);
});

test('setup rejects a forged handoff before any request', async t => {
  const f = await appFixture(t, { handoff: JSON.stringify({ lucidityBuildSetup: 1, origin: 'https://evil.example', token: 'a'.repeat(64) }) + '\n' });
  await assert.rejects(f.setup.withSession(call => call('state')));
  assert.equal(f.children[0]!.child.killed, 1);
  assert.deepEqual(f.calls, []);
});

test('fresh account expands the sealed fixture, pairs once and verifies the installed local identity', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fresh-account-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = '01900000-0000-7000-8000-000000000001', pairedAt = '2026-12-18T10:00:00.000Z';
  const apiUrl = 'https://fixture.test', key = 'luc_fixture', code = 'C0FFEE00C0FFEE00C0FFEE00';
  const view: ConnectionView = { auth: 'signed-in', account: { id: 'fresh', name: 'Fixture', email: 'fresh@fixture.test' },
    connected: true, presence: { type: 'presence', daemonConnected: false, computer: null } };
  let approved = false;
  const f = await appFixture(t, { async onCall(route) {
    if (route === 'begin') {
      await writeFile(path.join(directory, 'computer-id'), id);
      await writeFile(path.join(directory, 'setup-pending.json'), JSON.stringify({ key, apiUrl, code, setup: { accountId: 'fresh', computerId: id } }));
    }
    if (route === 'finish') {
      assert.equal(approved, true);
      await writeFile(path.join(directory, 'config.json'), JSON.stringify({ apiKey: key, apiUrl }));
      await rm(path.join(directory, 'setup-pending.json'));
    }
    if (route === 'start-background') {
      view.presence!.computer = { id, pairedAt, name: 'Fixture', lastSeenAt: pairedAt };
      view.presence!.daemonConnected = true;
      view.presence!.runtime = { protocol: 1, managedUpdates: 1, features: [], permissions: [],
        defaults: { chat: 'claude', code: 'codex' }, providers: {
          claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
        } };
      view.workReady = true;
    }
  } });
  const local = new LocalPairing(directory, apiUrl, async (_, init) => {
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + key);
    return Response.json({ id: approved ? 'fresh' : 'unapproved' });
  });
  const controller = new ComputerSetup({ apiUrl, setup: f.setup, view: () => view, credential: () => 'fixture',
    local, refresh: async () => { view.localComputerId = (await local.identity()).id; }, readyTimeoutMs: 0,
    fetch: async (url, init) => {
      if (init?.method === 'POST') {
        assert.equal(approved, false);
        assert.equal(String(url), apiUrl + '/api/computer-setup/switch');
        assert.deepEqual(JSON.parse(String(init.body)), { expectedComputerId: null, code });
        approved = true;
      }
      return Response.json(approved ? { computerId: id, pairedAt } : {});
    } });
  assert.equal((await controller.info()).verifiedLocal, false);
  await assert.rejects(stat(f.retained), { code: 'ENOENT' });
  assert.equal((await controller.start()).message, undefined);
  assert.equal((await controller.info()).status, 'connected');
  assert.equal(view.localComputerId, id);
  assert.equal(f.children.length, 1);
  assert.deepEqual(f.calls, ['begin', 'poll', 'finish', 'start-background']);
});
