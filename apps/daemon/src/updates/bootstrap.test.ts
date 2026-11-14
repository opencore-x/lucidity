import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { create } from 'tar';
import type { ReleaseCatalog } from '@lucidity/shared';
import { prepareUpdateBootstrap, assertBootstrapRuntime } from './bootstrap.js';
import { UpdateBootstrapSchema } from './bootstrapConfig.js';
import { UpdateJournal } from './journal.js';

// npm's public executable entry, resolved without loading its implementation.
const npmCandidates = [process.env['TEST_NPM_CLI'], process.env['npm_execpath'], ...(process.env['PATH'] ?? '').split(delimiter)
  .map((directory) => join(directory, process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : 'npm'))];
const npmCli = npmCandidates.filter((path): path is string => !!path && existsSync(path)).map((path) => realpathSync(path)).find((path) => path.endsWith('npm-cli.js'));
if (!npmCli) throw new Error('Set TEST_NPM_CLI to the installed npm CLI entry to run bootstrap acceptance tests');

async function fixture(run: (data: {
  config: ReturnType<typeof UpdateBootstrapSchema.parse>; catalog: ReleaseCatalog;
  fetch: typeof fetch; calls: string[];
}) => Promise<void>) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'lucidity-bootstrap-')));
  try {
    const pkg = join(root, 'package');
    await mkdir(join(pkg, 'dist'), { recursive: true }); await mkdir(join(pkg, 'bin'));
    const manifest = { name: '@opencorelabs/lucidity', version: '0.10.0', type: 'module', lucidityUpdate: { protocol: 1, stateEpoch: 1 } };
    await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest));
    await writeFile(join(pkg, 'npm-shrinkwrap.json'), JSON.stringify({ name: manifest.name, version: manifest.version,
      lockfileVersion: 3, packages: { '': { name: manifest.name, version: manifest.version } } }));
    for (const file of ['bin/lucidity.js', 'dist/index.js', 'dist/updateService.js'])
      await writeFile(join(pkg, file), 'throw new Error("bootstrap must never execute this");');
    const archive = join(root, 'runtime.tgz');
    await create({ cwd: root, file: archive, gzip: true, portable: true }, ['package']);
    const bytes = await readFile(archive), pair = generateKeyPairSync('ed25519');
    const config = UpdateBootstrapSchema.parse({ schema: 1, directory: join(root, 'managed'),
      npmCli, channel: 'stable', feedUrl: 'https://updates.example.com/stable.json',
      keys: { test: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() },
      release: { version: manifest.version, stateEpoch: 1, updateProtocol: 1, nodeMinimum: '22.13.0', platforms: [`${process.platform}-${process.arch}`],
        archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.10.0.tgz',
        bytes: bytes.length, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` } });
    const catalog: ReleaseCatalog = { schema: 2, channel: 'stable', sequence: 1, issuedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(), minimumVersion: manifest.version, withdrawnVersions: [],
      distributionPaused: false, serverProtocols: [1], rollout: { percent: 100, salt: 'test' }, clients: [],
      daemons: [{ artifact: config.release, clientProtocols: [1], serverProtocols: [1], features: [] }] };
    const calls: string[] = [];
    const fetch = (async (input: any) => {
      const url = String(input); calls.push(url);
      if (url === config.release.archiveUrl) return new Response(bytes);
      assert.equal(url, config.feedUrl);
      const payload = Buffer.from(JSON.stringify(catalog));
      return new Response(JSON.stringify({ keyId: 'test', payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') }));
    }) as typeof globalThis.fetch;
    await run({ config, catalog, fetch, calls });
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('bootstrap prepares a real locked package, persists policy, and safely resumes without executing it', () => fixture(async ({ config, fetch, calls }) => {
  const result = await prepareUpdateBootstrap(config, { fetch });
  assert.deepEqual(JSON.parse(await readFile(result.configPath, 'utf8')), config);
  await access(result.supervisorEntry);
  assert.deepEqual(calls, [config.feedUrl, config.release.archiveUrl, config.feedUrl]);
  assert.deepEqual(await prepareUpdateBootstrap(config, { fetch }), result);
  assert.equal(calls.length, 4);
  await assert.rejects(prepareUpdateBootstrap({ ...config, feedUrl: 'https://other.example.com/feed' }, { fetch }), /cannot be overwritten/);
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: 1, channel: 'stable' });
  try {
    assert.equal(journal.read().checkpoint?.sequence, 1);
    await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /already running/);
  } finally { journal.close(); }
}));

test('retrying prepared setup revalidates withdrawal and preserves the existing runtime and configuration', () => fixture(async ({ config, catalog, fetch, calls }) => {
  const result = await prepareUpdateBootstrap(config, { fetch });
  const original = await readFile(result.configPath, 'utf8');
  catalog.sequence++;
  catalog.withdrawnVersions.push(config.release.version);
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /not approved/);
  assert.equal(await readFile(result.configPath, 'utf8'), original);
  await access(result.supervisorEntry);
  assert.equal(calls.filter(url => url === config.release.archiveUrl).length, 1);
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: 1, channel: 'stable' });
  try { assert.equal(journal.read().checkpoint?.sequence, 2); assert.equal(journal.allowNewWork(), false); }
  finally { journal.close(); }
}));

test('prepared setup cannot bypass offline, expired, paused or forged catalog checks', () => fixture(async ({ config, catalog, fetch }) => {
  const result = await prepareUpdateBootstrap(config, { fetch });
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: async () => { throw Error('offline'); } }), /offline/);
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: async () => new Response('{}') }));
  await assert.rejects(prepareUpdateBootstrap(config, { fetch, now: () => Date.now() + 7200_000 }), /expired/);
  catalog.sequence++;
  catalog.distributionPaused = true;
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /not approved/);
  await access(result.supervisorEntry);
}));

test('withdrawal during preparation preserves the restriction and never writes an activation configuration', () => fixture(async ({ config, catalog, fetch }) => {
  const changingFetch = (async (...args: Parameters<typeof fetch>) => {
    const response = await fetch(...args);
    if (String(args[0]) === config.release.archiveUrl) { catalog.sequence++; catalog.withdrawnVersions.push(config.release.version); }
    return response;
  }) as typeof fetch;
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: changingFetch }), /not approved/);
  await assert.rejects(access(join(config.directory, 'bootstrap.json')));
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: 1, channel: 'stable' });
  try { assert.equal(journal.read().checkpoint?.sequence, 2); assert.equal(journal.allowNewWork(), false); }
  finally { journal.close(); }
}));

test('unsupported runtime and paused, forged or undeclared releases cannot bootstrap', () => fixture(async ({ config, catalog, fetch, calls }) => {
  assert.throws(() => assertBootstrapRuntime(config, 'unsupported'), /does not support/);
  assert.throws(() => assertBootstrapRuntime(config, undefined, '20.0.0'), /does not support/);
  await assert.rejects(prepareUpdateBootstrap({ ...config, release: { ...config.release, updateProtocol: 2 } }, { fetch }), /does not support/);
  catalog.distributionPaused = true;
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /not approved/);
  assert.equal(calls.includes(config.release.archiveUrl), false);
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: (async () => new Response('{}')) as typeof fetch }));
  await assert.rejects(access(join(config.directory, 'bootstrap.json')));
}));
