import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, access } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { generateKeyPairSync } from 'node:crypto';
import { runUpdateCli } from './updateCli.js';

test('source checkouts cannot enroll, install or run managed services through the packaged CLI', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lucidity-update-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = join(root, 'seed.json'), directory = join(root, 'managed');
  await writeFile(config, JSON.stringify({ schema: 1, directory, npmCli: join(root, 'npm-cli.js'), channel: 'stable',
    feedUrl: 'https://updates.example.com/stable.json', keys: { release: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString() },
    release: { version: '0.10.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.10.0.tgz',
      integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100, platforms: ['darwin-arm64'],
      nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 } }));
  for (const action of ['prepare', 'setup', 'install', 'run']) await assert.rejects(runUpdateCli([action, config]), /source checkouts remain unmanaged/);
  await assert.rejects(runUpdateCli(['setup', config, '--app']), /source checkouts remain unmanaged/);
  await assert.rejects(runUpdateCli(['unknown', config]), /Usage/);
  for (const args of [['prepare', config, '--app'], ['setup', config, '--browser'], ['setup', config, '--app', '--app']])
    await assert.rejects(runUpdateCli(args), /Usage/);
  await assert.rejects(access(directory));
});
