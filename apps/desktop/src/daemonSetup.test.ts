import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { execFileSync, type ChildProcess } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DesktopDaemonSetup } from './daemonSetup.js';
import type { ConnectionView } from './protocol.js';
import type { ComputerPresence } from '@lucidity/shared';

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'desktop-setup-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const payload = path.join(root, 'payload'), retained = path.join(root, 'retained'), managed = path.join(root, 'managed');
  const node = process.platform === 'win32' ? 'node.exe' : 'node';
  const contents = { [node]: 'fixture executable', 'lucidity/dist/index.js': 'fixture entry',
    'lucidity/package.json': JSON.stringify({ name: '@opencorelabs/lucidity', lucidityUpdate: { protocol: 1 } }), 'npm/bin/npm-cli.js': 'fixture npm' };
  const files: Record<string, string> = {};
  for (const [relative, content] of Object.entries(contents)) {
    await mkdir(path.dirname(path.join(payload, relative)), { recursive: true });
    await writeFile(path.join(payload, relative), content);
    files[relative] = createHash('sha256').update(content).digest('hex');
  }
  const manifest = { schema: 1, platform: `${process.platform}-${process.arch}`, apiUrl: 'https://fixture.test', files,
    bootstrap: { channel: 'stable', feedUrl: 'https://fixture.test/catalog.json',
      keys: { test: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString() },
      release: { version: '0.9.6', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.9.6.tgz',
        integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: [`${process.platform}-${process.arch}`], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 } } };
  await writeFile(path.join(payload, 'manifest.json'), JSON.stringify(manifest));
  let view: ConnectionView = { auth: 'signed-in', account: { id: 'account', name: 'Test', email: 'test@fixture.test' },
    connected: true, presence: { type: 'presence', daemonConnected: false, computer: null } };
  const launches: { executable: string; args: string[]; child: EventEmitter }[] = [];
  const finished: number[] = [];
  const setup = new DesktopDaemonSetup({ payload, retained, managed, apiUrl: manifest.apiUrl, view: () => view,
    finished: () => { finished.push(Date.now()); },
    launch: (executable, args) => { const child = new EventEmitter(); launches.push({ executable, args, child }); return child as ChildProcess; } });
  const wait = async (condition: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 200; i++) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
    throw Error('Setup did not settle');
  };
  return { setup, payload, retained, managed, manifest, launches, finished, wait, setView: (value: ConnectionView) => { view = value; }, get view() { return view; } };
}

test('setup retains verified runtime, coalesces clicks and retries without claiming readiness', async t => {
  const f = await fixture(t);
  assert.equal((await f.setup.state()).available, true);
  await Promise.all([f.setup.start(), f.setup.start()]);
  await f.wait(() => f.launches.length === 1);
  const launch = f.launches[0]!;
  assert.ok(launch.executable.startsWith(f.retained + path.sep));
  assert.deepEqual(launch.args.slice(1, 3), ['updates', 'setup']);
  const config = JSON.parse(await readFile(launch.args[3]!, 'utf8'));
  assert.equal(config.directory, f.managed);
  assert.ok(config.npmCli.startsWith(f.retained + path.sep));
  assert.equal(config.bundledRuntime.directory, path.dirname(launch.executable));
  const inventory = await readFile(path.join(config.bundledRuntime.directory, 'manifest.json'));
  assert.equal(createHash('sha256').update(inventory).digest('hex'), config.bundledRuntime.manifestSha256);
  assert.deepEqual(JSON.parse(inventory.toString()), f.manifest);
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

test('setup rejects a corrupt payload, wrong target and missing payload without launching', async t => {
  const f = await fixture(t);
  await writeFile(path.join(f.payload, 'lucidity/dist/index.js'), 'changed');
  await f.setup.start(); await f.wait(async () => !(await f.setup.state()).running);
  assert.equal(f.launches.length, 0);
  await writeFile(path.join(f.payload, 'manifest.json'), JSON.stringify({ ...f.manifest, platform: 'wrong-target' }));
  assert.equal((await f.setup.state()).available, false);
  await rm(f.payload, { recursive: true });
  assert.equal((await f.setup.state()).available, false);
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

test('payload staging copies only verified inventory and detects post-signing changes', async t => {
  const f = await fixture(t);
  f.manifest.apiUrl = 'https://api.lucidity.build';
  await writeFile(path.join(f.payload, 'manifest.json'), JSON.stringify(f.manifest));
  await writeFile(path.join(f.payload, 'unlisted-secret.txt'), 'excluded');
  const destination = path.join(f.retained, 'staged');
  const args = ['--import', 'tsx', 'scripts/stage-daemon-setup.ts', f.payload, destination, f.manifest.platform];
  execFileSync(process.execPath, args, { stdio: 'pipe' });
  assert.equal(await readFile(path.join(destination, 'manifest.json'), 'utf8'), JSON.stringify(f.manifest));
  await assert.rejects(readFile(path.join(destination, 'unlisted-secret.txt')));
  const verify = ['--import', 'tsx', 'scripts/stage-daemon-setup.ts', destination, destination, f.manifest.platform, '--verify-only'];
  execFileSync(process.execPath, verify, { stdio: 'pipe' });
  await writeFile(path.join(destination, 'lucidity/dist/index.js'), 'mutated after signing');
  assert.throws(() => execFileSync(process.execPath, verify, { stdio: 'pipe' }));
});

test('payload rejects traversal, credentials and symbolic links', async t => {
  const f = await fixture(t);
  for (const relative of ['../escape', 'lucidity/../../escape', 'lucidity/.env', 'lucidity/private.p8']) {
    await writeFile(path.join(f.payload, 'manifest.json'), JSON.stringify({ ...f.manifest,
      files: { ...f.manifest.files, [relative]: 'a'.repeat(64) } }));
    await assert.rejects(f.setup.verifyPayload());
  }
  await writeFile(path.join(f.payload, 'manifest.json'), JSON.stringify(f.manifest));
  const entry = path.join(f.payload, 'lucidity/dist/index.js');
  await rm(entry);
  await writeFile(path.join(f.payload, 'outside.js'), 'fixture entry');
  await symlink(path.join(f.payload, 'outside.js'), entry);
  await assert.rejects(f.setup.verifyPayload(), /verification failed/);
});

async function appFixture(t: TestContext, options: { configured?: boolean; handoff?: string; poll?: string[] } = {}) {
  const f = await fixture(t);
  const origin = 'http://127.0.0.1:45678', token = 'a'.repeat(64);
  const calls: string[] = [], children: { args: string[]; child: EventEmitter & { stdout: PassThrough; killed: number } }[] = [];
  const opened: string[] = [], finished: number[] = [];
  const polls = [...(options.poll ?? ['pending', 'approved'])];
  let view: ConnectionView = { auth: 'signed-out', connected: false, presence: null };
  const setup = new DesktopDaemonSetup({ payload: f.payload, retained: f.retained, managed: f.managed, apiUrl: f.manifest.apiUrl,
    view: () => view, configured: async () => !!options.configured, finished: () => { finished.push(Date.now()); },
    openBrowser: async url => { opened.push(url); }, timing: { handoffMs: 2_000, accountMs: 2_000, approvalMs: 2_000, pollMs: 5 },
    launch: (_, args, __, app) => {
      assert.equal(app, true);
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
      if (route === 'state') return Response.json({ existing: false });
      if (route === 'begin') return Response.json({ code: 'C0FFEE00C0FFEE00C0FFEE00' });
      if (route === 'poll') return Response.json({ status: polls.shift() ?? 'approved' });
      if (route === 'start-background') setTimeout(() => children.at(-1)!.child.emit('exit', 0), 5);
      return Response.json({ ok: true });
    } });
  const signedIn = (computer: ComputerPresence['computer'] = null) => {
    view = { auth: 'signed-in', account: { id: 'account', name: 'Test', email: 'test@fixture.test' }, connected: true,
      presence: { type: 'presence', daemonConnected: false, computer } };
  };
  return { ...f, setup, calls, children, opened, finished, signedIn };
}

test('sign-in pairs this computer too, then the app finishes setup without a browser', async t => {
  const f = await appFixture(t);
  assert.equal(await f.setup.companionCode(), 'C0FFEE00C0FFEE00C0FFEE00');
  assert.equal(f.children.length, 1);
  assert.deepEqual(f.children[0]!.args.slice(-3, -1), ['setup', f.children[0]!.args.at(-2)]);
  assert.equal(f.children[0]!.args.at(-1), '--app');
  assert.deepEqual(f.calls, ['state', 'begin']);
  assert.equal(await f.setup.companionCode(), 'C0FFEE00C0FFEE00C0FFEE00', 'a repeated sign-in reuses the same setup');
  assert.equal(f.children.length, 1);
  f.setup.afterSignIn();
  assert.equal((await f.setup.state()).running, true);
  await new Promise(resolve => setTimeout(resolve, 30));
  f.signedIn();
  await f.wait(() => f.finished.length === 1);
  assert.deepEqual(f.calls.slice(4), ['poll', 'poll', 'finish', 'start-background']);
  assert.deepEqual(f.opened, []);
  await f.wait(async () => !(await f.setup.state()).running);
  assert.match((await f.setup.state()).message ?? '', /Waiting for this computer to connect/);
});

test('sign-in setup revokes its request instead of replacing another paired computer', async t => {
  const f = await appFixture(t);
  await f.setup.companionCode();
  f.signedIn({ id: 'other-host', name: 'Other', pairedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() });
  f.setup.afterSignIn();
  await f.wait(async () => !(await f.setup.state()).running);
  assert.deepEqual(f.calls.slice(2), ['cancel']);
  assert.match((await f.setup.state()).message ?? '', /another paired computer/);
});

test('sign-in setup falls back to the setup page when the agent is never approved', async t => {
  const f = await appFixture(t, { poll: Array(1000).fill('pending') });
  await f.setup.companionCode();
  f.signedIn();
  f.setup.afterSignIn();
  await f.wait(async () => /Open setup/.test((await f.setup.state()).message ?? ''));
  assert.equal(f.calls.includes('finish'), false);
  await f.setup.start();
  assert.deepEqual(f.opened, [`http://127.0.0.1:45678/#session=${'a'.repeat(64)}`]);
  assert.equal(f.children.length, 1, 'the waiting setup is reused, not launched twice');
});

test('sign-in skips the computer when it is set up already or setup sends a bad session', async t => {
  const configured = await appFixture(t, { configured: true });
  assert.equal(await configured.setup.companionCode(), undefined);
  assert.equal(configured.children.length, 0);
  const forged = await appFixture(t, { handoff: JSON.stringify({ lucidityBuildSetup: 1, origin: 'https://evil.example', token: 'a'.repeat(64) }) + '\n' });
  assert.equal(await forged.setup.companionCode(), undefined);
  assert.equal(forged.children[0]!.child.killed, 1);
  assert.deepEqual(forged.calls, []);
});
