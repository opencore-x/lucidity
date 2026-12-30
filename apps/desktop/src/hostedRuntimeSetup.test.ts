import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { create } from 'tar';
import { assembleHostedSetup, catalogTrust, hostedNodeProbeTimeout, inspectRuntimeArchive } from '../scripts/hosted-runtime-setup.js';

const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const release = { version: '0.19.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.19.0.tgz',
  integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 1, platforms: ['darwin-arm64', 'darwin-x64', 'win32-x64'] as const,
  nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 };
const publicKey = () => generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();

test('the hosted signing entry loads the runtime verifier under tsx', () => {
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/hosted-signing.mts', 'windows'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', timeout: 30_000,
  });
  assert.ifError(child.error);
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stderr, /^Usage: hosted-signing\.mts windows\|prepare-mac\|sign-mac\|windows-tester ABS_WORK_DIRECTORY$/m);
});

test('only the Intel Node probe on Apple Silicon gets the longer startup timeout', () => {
  assert.equal(hostedNodeProbeTimeout('darwin-x64', { platform: 'darwin', arch: 'arm64' }), 90_000);
  assert.equal(hostedNodeProbeTimeout('darwin-arm64', { platform: 'darwin', arch: 'arm64' }), 30_000);
  assert.equal(hostedNodeProbeTimeout('darwin-x64', { platform: 'darwin', arch: 'x64' }), 30_000);
  assert.equal(hostedNodeProbeTimeout('win32-x64', { platform: 'win32', arch: 'x64' }), 30_000);
});

test('catalog trust accepts the reviewed map independently of whitespace and rejects changes', () => {
  const keys = { a: publicKey(), z: publicKey() };
  const raw = JSON.stringify({ z: keys.z, a: keys.a }, null, 2);
  const sha256 = hash(JSON.stringify(keys));
  assert.deepEqual(catalogTrust(raw, sha256), { keys, sha256 });
  assert.throws(() => catalogTrust(JSON.stringify({ a: keys.z, z: keys.a }), sha256), /reviewed SHA-256/);
  assert.throws(() => catalogTrust('invalid', sha256), /JSON catalog public key map/);
});

test('an authenticated runtime archive can be sealed without accepting changed bytes or private files', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-hosted-setup-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const name = '@opencorelabs/lucidity';
  const inputs = {
    node: 'fixture node', 'node-LICENSE': 'fixture Node license',
    'lucidity/package.json': JSON.stringify({ name, version: release.version, type: 'module', lucidityUpdate: { protocol: 1, stateEpoch: 1 } }),
    'lucidity/npm-shrinkwrap.json': JSON.stringify({ name, version: release.version, lockfileVersion: 3, packages: { '': { name, version: release.version } } }),
    'lucidity/.lucidity-release.json': JSON.stringify(release), 'lucidity/LICENSE': 'fixture app license',
    'lucidity/bin/lucidity.js': 'fixture cli', 'lucidity/dist/index.js': 'fixture daemon',
    'npm/bin/npm-cli.js': 'fixture npm', 'npm/package.json': '{"name":"npm"}', 'npm/LICENSE': 'fixture npm license',
  };
  for (const [file, text] of Object.entries(inputs)) {
    const path = join(source, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  const directory = join(root, 'archive');
  await mkdir(directory);
  const input = join(directory, 'inputs.tgz');
  const files = Object.keys(inputs);
  const archive = async (paths: string[]) => {
    await create({ file: input, cwd: source, gzip: true, noDirRecurse: true }, paths);
    return { platform: 'darwin-arm64', files: paths.length,
      unpackedBytes: Object.values(inputs).reduce((sum, text) => sum + Buffer.byteLength(text), 0),
      sha256: hash(await readFile(input)) };
  };
  const receipt = await archive(files);
  await assert.rejects(inspectRuntimeArchive(input, { ...receipt, sha256: '0'.repeat(64) }), /changed before extraction/);
  await writeFile(join(source, 'lucidity/.npmrc'), 'unreviewed');
  await assert.rejects(inspectRuntimeArchive(input, await archive([...files, 'lucidity/.npmrc'])), /Unsafe/);
  if (process.platform !== 'win32') {
    await symlink('node', join(source, 'link'));
    await assert.rejects(inspectRuntimeArchive(input, await archive([...files, 'link'])), /Unsafe/);
  }
  const keys = { fixture: publicKey() };
  const trust = catalogTrust(JSON.stringify(keys), hash(JSON.stringify(keys)));
  const output = await assembleHostedSetup(input, await archive(files), { ...release, platforms: [...release.platforms] }, trust, join(root, 'sealed'));
  const manifest = JSON.parse(await readFile(join(output.directory, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.bootstrap, { channel: 'internal', feedUrl: 'https://api.lucidity.my/computer-releases/catalogs/internal.json', keys, release });
  assert.equal(manifest.platform, 'darwin-arm64');
});
