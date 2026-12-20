import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { nativePayloadFiles, signMacDaemonSetup } from '../scripts/mac-daemon-signing.js';

test('native payload discovery includes extensionless executables and native addons, excluding scripts and other platforms', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'native-payload-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const contents = { node: Buffer.from('cffaedfe00000000', 'hex'), 'pty.node': Buffer.from('feedfacf00000000', 'hex'),
    universal: Buffer.from('cafebabe00000000', 'hex'), 'index.js': Buffer.from('console.log(1)'),
    'windows.exe': Buffer.from('4d5a0000', 'hex'), linux: Buffer.from('7f454c46', 'hex'), empty: Buffer.alloc(0) };
  for (const [file, bytes] of Object.entries(contents)) await writeFile(path.join(root, file), bytes);
  assert.deepEqual(await nativePayloadFiles(root, Object.keys(contents)), ['node', 'pty.node', 'universal']);
});

test('Mac signing refuses debugger entitlements and unreviewed inventory before creating output', { skip: process.platform !== 'darwin' }, async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'native-signing-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bundle = path.join(root, 'bundle'); await mkdir(bundle);
  const files: Record<string, string> = {};
  const claude = 'lucidity/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude';
  const content: Record<string, Buffer> = { node: Buffer.from('cffaedfe00000000', 'hex'),
    [claude]: Buffer.from('cffaedfe00000000', 'hex'),
    'lucidity/dist/index.js': Buffer.from('fixture'), 'lucidity/bin/lucidity.js': Buffer.from('fixture'), 'npm/bin/npm-cli.js': Buffer.from('fixture'),
    'lucidity/package.json': Buffer.from(JSON.stringify({ name: '@opencorelabs/lucidity', lucidityUpdate: { protocol: 1 } })) };
  for (const [file, bytes] of Object.entries(content)) {
    await mkdir(path.dirname(path.join(bundle, file)), { recursive: true });
    await writeFile(path.join(bundle, file), bytes); files[file] = createHash('sha256').update(bytes).digest('hex');
  }
  const release = { version: '0.9.6', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.9.6.tgz',
    integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 1, platforms: ['darwin-arm64'], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 };
  const manifest = JSON.stringify({ schema: 1, platform: 'darwin-arm64', apiUrl: 'https://api.lucidity.my', files,
    bootstrap: { channel: 'internal', feedUrl: 'https://fixture.test/catalog.json', release,
      keys: { fixture: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString() } } });
  await writeFile(path.join(bundle, 'manifest.json'), manifest);
  const plist = path.join(root, 'debug.plist');
  await writeFile(plist, '<?xml version="1.0"?><plist version="1.0"><dict><key>com.apple.security.get-task-allow</key><true/></dict></plist>');
  const config = { bundle: { directory: bundle, manifestSha256: createHash('sha256').update(manifest).digest('hex') },
    identity: 'Developer ID Application: Fixture', team: 'AAAAAAAAAA', entitlements: { node: plist } };
  const output = path.join(root, 'signed');
  await assert.rejects(signMacDaemonSetup(config, output), /debugger/);
  await assert.rejects(signMacDaemonSetup({ ...config, entitlements: { [claude]: plist, node: plist } }, output), /upstream Claude Code entitlements/);
  await assert.rejects(stat(output), /ENOENT/);
  await assert.rejects(signMacDaemonSetup({ ...config, bundle: { ...config.bundle, manifestSha256: '0'.repeat(64) } }, output), /reviewed bundle/);
});
