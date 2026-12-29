import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import type { DaemonRelease } from '@lucidity/shared';
import { copyDaemonSetupInputs, prepareDaemonSetup } from '../scripts/daemon-setup-payload.js';

test('staged files can be sealed by the existing setup assembler with reviewed trust metadata', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'desktop-runtime-inputs-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const release: DaemonRelease = { version: '0.19.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.19.0.tgz',
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 1, platforms: ['darwin-arm64', 'darwin-x64', 'win32-x64'],
    nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 };
  const name = '@opencorelabs/lucidity';
  const contents = {
    'runtime/package.json': JSON.stringify({ name, version: release.version, type: 'module', lucidityUpdate: { protocol: 1, stateEpoch: 1 } }),
    'runtime/npm-shrinkwrap.json': JSON.stringify({ name, version: release.version, lockfileVersion: 3, packages: { '': { name, version: release.version } } }),
    'runtime/.lucidity-release.json': JSON.stringify(release),
    'runtime/README.md': 'fixture',
    'runtime/LICENSE': 'daemon license',
    'runtime/bin/lucidity.js': 'fixture cli',
    'runtime/dist/index.js': 'fixture daemon',
    'runtime/vendor/check/package.json': '{"name":"fixture"}',
    'runtime/node_modules/.bin/fixture': 'omit wrapper',
    'npm/package.json': '{"name":"npm"}',
    'npm/LICENSE': 'npm license',
    'npm/bin/npm-cli.js': 'fixture npm',
    'npm/.npmrc': 'omit local file',
    'node': 'fixture Node bytes',
    'LICENSE': 'Node license',
  };
  for (const [file, body] of Object.entries(contents)) {
    const path = join(root, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }
  await symlink(join(root, 'runtime/vendor/check'), join(root, 'runtime/node_modules/check'), process.platform === 'win32' ? 'junction' : 'dir');
  const source = { runtimeDirectory: join(root, 'runtime'), npmDirectory: join(root, 'npm'), nodeBinary: join(root, 'node'), nodeLicense: join(root, 'LICENSE') };
  const inputs = join(root, 'inputs');
  const staged = await copyDaemonSetupInputs(source, release, 'win32-x64', inputs);
  assert.equal(staged.files['node.exe'], createHash('sha256').update(contents.node).digest('hex'));
  assert.equal(await readFile(join(inputs, 'lucidity/node_modules/check/package.json'), 'utf8'), '{"name":"fixture"}');
  assert.equal(staged.files['lucidity/node_modules/.bin/fixture'], undefined);
  assert.equal(staged.files['npm/.npmrc'], undefined);
  await assert.rejects(stat(join(inputs, 'manifest.json')), { code: 'ENOENT' });
  await assert.rejects(copyDaemonSetupInputs(source, release, 'win32-x64', inputs), { code: 'EEXIST' });

  const sealed = await prepareDaemonSetup({
    metadata: { schema: 1, platform: 'win32-x64', apiUrl: 'https://fixture.test', bootstrap: {
      channel: 'internal', feedUrl: 'https://fixture.test/catalog', release,
      keys: { fixture: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString() },
    } },
    runtimeDirectory: join(inputs, 'lucidity'), npmDirectory: join(inputs, 'npm'),
    nodeBinary: join(inputs, 'node.exe'), nodeLicense: join(inputs, 'node-LICENSE'),
  }, join(root, 'sealed'));
  const manifest = JSON.parse(await readFile(join(sealed.directory, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.files, staged.files);
  await assert.rejects(copyDaemonSetupInputs(source, { ...release, bytes: 2 }, 'win32-x64', join(root, 'mismatch')),
    /prepared runtime matching the bootstrap release/);
});
