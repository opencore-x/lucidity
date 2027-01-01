import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { create } from 'tar';
import { verifyInstalledDaemon } from '../../../scripts/desktop-release/native-acceptance-inputs.mjs';
import { setupArchiveName } from '../src/daemonSetupArchive.ts';

const sha256 = value => createHash('sha256').update(value).digest('hex');

test('installed daemon verification checks the real archive, catalog release, trust and seal', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'installed-daemon-seal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const resources = join(directory, 'resources');
  const payload = join(resources, 'daemon-setup');
  const source = join(directory, 'fixture-source');
  await mkdir(payload, { recursive: true });
  const files = {};
  for (const name of ['node.exe', 'lucidity/bin/lucidity.js', 'lucidity/dist/index.js',
    'lucidity/package.json', 'npm/bin/npm-cli.js']) {
    const file = join(source, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, name);
    files[name] = sha256(name);
  }
  const keys = { fixture: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }) };
  const release = { version: '0.9.6', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.9.6.tgz',
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: ['win32-x64'],
    nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 };
  const manifest = JSON.stringify({ schema: 1, platform: 'win32-x64', apiUrl: 'https://api.lucidity.build', files,
    bootstrap: { channel: 'internal', feedUrl: 'https://api.lucidity.my/computer-releases/catalogs/internal.json', keys, release } });
  await writeFile(join(payload, 'manifest.json'), manifest);
  const archive = join(payload, setupArchiveName);
  const pack = () => create({ cwd: source, gzip: true, file: archive }, Object.keys(files));
  await pack();
  const inputs = { resources, target: 'windows-x64', expectedSeal: sha256(manifest), release, keys };
  assert.equal(await verifyInstalledDaemon(inputs), inputs.expectedSeal);
  assert.equal(await verifyInstalledDaemon({ ...inputs, archiveSha256: sha256(await readFile(archive)) }), inputs.expectedSeal);
  await assert.rejects(verifyInstalledDaemon({ ...inputs, archiveSha256: 'f'.repeat(64) }), /setup archive/i);
  await assert.rejects(verifyInstalledDaemon({ ...inputs, expectedSeal: 'f'.repeat(64) }), /seal differs/);
  await assert.rejects(verifyInstalledDaemon({ ...inputs, keys: {} }), /trust differs/);
  await assert.rejects(verifyInstalledDaemon({ ...inputs, release: { ...release, bytes: 101 } }), /declaration differs/);
  await assert.rejects(verifyInstalledDaemon({ ...inputs, target: 'macos-arm64' }), /does not match this app/);
  await writeFile(join(source, 'node.exe'), 'mutated!');
  await pack();
  await assert.rejects(verifyInstalledDaemon(inputs), /setup archive/i);
});
