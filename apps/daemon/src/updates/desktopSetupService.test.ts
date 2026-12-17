import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareDesktopUpdateService } from './desktopSetupService.js';
import { UpdateBootstrapSchema } from './bootstrapConfig.js';

async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-desktop-preflight-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { publicKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const seed = UpdateBootstrapSchema.parse({
    schema: 1, directory, npmCli: join(directory, 'npm.js'), channel: 'stable',
    feedUrl: 'https://releases.example/catalog.json', keys: { fixture: key },
    release: { version: '0.14.0', updateProtocol: 1, stateEpoch: 1, nodeMinimum: '22.13.0',
      platforms: ['darwin-arm64'], archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.14.0.tgz',
      integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, bytes: 100 },
  });
  return { seed, path: join(directory, 'bootstrap.json') };
}

test('desktop waits for bootstrap verification and defers service changes until background start', async t => {
  const { seed, path } = await fixture(t);
  const calls: string[] = [];
  const ops = {
    async prepare(): Promise<void> { calls.push('prepare'); throw new Error('Catalog verification failed'); },
    async verify() { assert.fail('No saved bootstrap'); },
    async start(input: string) { assert.equal(input, path); calls.push('start'); },
  };
  await assert.rejects(prepareDesktopUpdateService(seed, ops), /Catalog verification failed/);
  assert.deepEqual(calls, ['prepare']);
  ops.prepare = async () => { calls.push('prepare-again'); };
  const start = await prepareDesktopUpdateService(seed, ops);
  assert.deepEqual(calls, ['prepare', 'prepare-again']);
  await start();
  assert.deepEqual(calls, ['prepare', 'prepare-again', 'start']);
});

test('desktop retries using the installed bootstrap and checks its directory', async t => {
  const { seed, path } = await fixture(t);
  const retained = { ...seed, npmCli: join(seed.directory, 'old', 'npm-cli.js') };
  const ops = {
    async prepare() { assert.fail('The installed bootstrap must be preserved'); },
    async verify(config: typeof seed) { assert.deepEqual(config, retained); },
    async start() { assert.fail('Preflight should never start a service'); },
  };
  await writeFile(path, JSON.stringify(retained));
  await prepareDesktopUpdateService(seed, ops);
  await writeFile(path, JSON.stringify({ ...retained, directory: join(seed.directory, 'other') }));
  await assert.rejects(prepareDesktopUpdateService(seed, ops), /different installation/);
  await rm(path);
  await mkdir(path);
  await assert.rejects(prepareDesktopUpdateService(seed, ops), /Unsafe installation ownership/);
});
