import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { prepareDaemonSetup } from '../scripts/daemon-setup-payload.js';
import { DesktopDaemonSetup } from './daemonSetup.js';
import { finalizeDaemonSetup } from '../scripts/finalize-daemon-payload.js';

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'setup-assembly-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const put = async (file: string, value: string) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), value);
  };
  const release = { version: '0.9.6', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.9.6.tgz',
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: ['darwin-arm64'],
    nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 };
  const identity = { name: '@opencorelabs/lucidity', version: release.version };
  await put('runtime/package.json', JSON.stringify({ ...identity, type: 'module', lucidityUpdate: { protocol: 1, stateEpoch: 1 } }));
  await put('runtime/npm-shrinkwrap.json', JSON.stringify({ ...identity, lockfileVersion: 3, packages: { '': identity } }));
  await put('runtime/.lucidity-release.json', JSON.stringify(release));
  for (const file of ['runtime/bin/lucidity.js', 'runtime/dist/index.js', 'runtime/LICENSE', 'npm/bin/npm-cli.js', 'npm/LICENSE', 'node', 'node-LICENSE'])
    await put(file, `fixture ${file}`);
  await put('npm/package.json', JSON.stringify({ name: 'npm', version: '10.9.3' }));
  const config = { metadata: { schema: 1, platform: 'darwin-arm64', apiUrl: 'https://api.lucidity.my',
    bootstrap: { channel: 'internal', feedUrl: 'https://fixture.test/catalog.json',
      keys: { fixture: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString() }, release } },
    runtimeDirectory: path.join(root, 'runtime'), npmDirectory: path.join(root, 'npm'),
    nodeBinary: path.join(root, 'node'), nodeLicense: path.join(root, 'node-LICENSE') };
  return { root, put, config, output: path.join(root, 'output') };
}

test('assembly materializes contained dependencies, retains licenses and produces a deterministic verified inventory', async t => {
  const f = await fixture(t);
  await f.put('npm/.npmrc', '//registry.npmjs.org/:_authToken=must-not-ship');
  await f.put('runtime/vendor/lib/index.js', 'export default 1');
  await mkdir(path.join(f.root, 'runtime/node_modules/.bin'), { recursive: true });
  await symlink('../vendor/lib', path.join(f.root, 'runtime/node_modules/lib'), 'junction');
  await symlink('../../bin/lucidity.js', path.join(f.root, 'runtime/node_modules/.bin/lucidity'));
  const first = await prepareDaemonSetup(f.config, f.output);
  assert.equal((await lstat(path.join(f.output, 'lucidity/node_modules/lib'))).isSymbolicLink(), false);
  assert.equal(await readFile(path.join(f.output, 'lucidity/node_modules/lib/index.js'), 'utf8'), 'export default 1');
  assert.equal(await readFile(path.join(f.output, 'node-LICENSE'), 'utf8'), 'fixture node-LICENSE');
  await assert.rejects(lstat(path.join(f.output, 'lucidity/node_modules/.bin')));
  await assert.rejects(lstat(path.join(f.output, 'npm/.npmrc')));
  const second = await prepareDaemonSetup(f.config, path.join(f.root, 'second'));
  assert.equal(first.manifestSha256, second.manifestSha256);
  await f.put('config.json', JSON.stringify(f.config));
  const cli = JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', 'scripts/prepare-daemon-setup.ts',
    path.join(f.root, 'config.json'), path.join(f.root, 'cli')], { encoding: 'utf8' }));
  assert.equal(cli.manifestSha256, first.manifestSha256);
  const setup = new DesktopDaemonSetup({ payload: f.output, retained: '', managed: '', target: 'darwin-arm64',
    apiUrl: f.config.metadata.apiUrl, view: () => ({ auth: 'signed-out', connected: false, presence: null }) });
  await setup.verifyPayload();
  await f.put('output/node', 'tampered');
  await assert.rejects(setup.verifyPayload(), /verification failed/);
});

test('assembly rejects escaping and cyclic dependency links and removes only its failed output', async t => {
  for (const escape of [true, false]) {
    const f = await fixture(t);
    await f.put('outside/private.txt', 'must not enter payload');
    await symlink(escape ? path.join(f.root, 'outside') : f.config.runtimeDirectory,
      path.join(f.config.runtimeDirectory, 'linked'), 'junction');
    await assert.rejects(prepareDaemonSetup(f.config, f.output), escape ? /escapes/ : /cycle/);
    await assert.rejects(lstat(f.output));
    assert.equal(await readFile(path.join(f.root, 'outside/private.txt'), 'utf8'), 'must not enter payload');
  }
});

test('assembly rejects private files, preserves existing output and rejects overlapping sources', async t => {
  const f = await fixture(t);
  await f.put('runtime/.npmrc', '//registry.npmjs.org/:_authToken=fixture');
  await assert.rejects(prepareDaemonSetup(f.config, f.output), /Unsafe payload path/);
  await assert.rejects(lstat(f.output));
  await f.put('output/keep.txt', 'existing payload');
  await assert.rejects(prepareDaemonSetup(f.config, f.output), /EEXIST/);
  assert.equal(await readFile(path.join(f.output, 'keep.txt'), 'utf8'), 'existing payload');
  await assert.rejects(prepareDaemonSetup(f.config, path.join(f.config.runtimeDirectory, 'output')), /separate/);
});

test('assembly refuses unmanaged or mismatched prepared releases and missing license files', async t => {
  const f = await fixture(t);
  f.config.metadata.bootstrap.release.version = '0.9.7';
  f.config.metadata.bootstrap.release.archiveUrl = f.config.metadata.bootstrap.release.archiveUrl.replace('0.9.6', '0.9.7');
  await assert.rejects(prepareDaemonSetup(f.config, f.output), /identity differs/);
  f.config.metadata.bootstrap.release.version = '0.9.6';
  f.config.metadata.bootstrap.release.archiveUrl = f.config.metadata.bootstrap.release.archiveUrl.replace('0.9.7', '0.9.6');
  await f.put('runtime/.lucidity-release.json', '{}');
  await assert.rejects(prepareDaemonSetup(f.config, f.output), /matching/);
  await f.put('runtime/.lucidity-release.json', JSON.stringify(f.config.metadata.bootstrap.release));
  await rm(path.join(f.root, 'npm/LICENSE'));
  await assert.rejects(prepareDaemonSetup(f.config, f.output), /ENOENT/);
  await assert.rejects(lstat(f.output));
});

test('finalization binds complete archive metadata while preserving payload bytes and original receipt', async t => {
  const f = await fixture(t), bundle = await prepareDaemonSetup(f.config, f.output);
  const original = await readFile(path.join(f.output, 'lucidity/.lucidity-release.json'));
  const release = { ...f.config.metadata.bootstrap.release, runtimeArchives: { 'darwin-arm64': {
    archiveUrl: 'https://updates.example.com/daemon-0.9.6-darwin-arm64.tgz', bytes: 100,
    integrity: f.config.metadata.bootstrap.release.integrity } } };
  const output = path.join(f.root, 'final');
  const result = await finalizeDaemonSetup(bundle, release, output);
  assert.notEqual(result.manifestSha256, bundle.manifestSha256);
  assert.deepEqual(JSON.parse(await readFile(path.join(output, 'lucidity/.lucidity-release.json'), 'utf8')), release);
  assert.deepEqual(await readFile(path.join(f.output, 'lucidity/.lucidity-release.json')), original);
  for (const file of ['node', 'npm/bin/npm-cli.js', 'lucidity/dist/index.js'])
    assert.deepEqual(await readFile(path.join(output, file)), await readFile(path.join(f.output, file)));
  await assert.rejects(finalizeDaemonSetup(bundle, release, output), /EEXIST/);
  await assert.rejects(finalizeDaemonSetup(bundle, { ...release, stateEpoch: 2 }, path.join(f.root, 'wrong')), /only add/);
  await assert.rejects(finalizeDaemonSetup(bundle, release, path.join(f.output, 'nested')), /outside/);
  await f.put('output/node', 'changed');
  await assert.rejects(finalizeDaemonSetup(bundle, release, path.join(f.root, 'tampered')), /verification/);
  await assert.rejects(lstat(path.join(f.root, 'tampered')), /ENOENT/);
});
